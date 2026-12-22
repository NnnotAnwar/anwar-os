import "server-only"
import { and, asc, eq, isNull, lte } from "drizzle-orm"
import { asViewer } from "@/core/auth"
import { hasModule } from "@/core/module-actions"
import type { Tx } from "@/db"
import { parcelsEvents as e, parcelsParcels as p } from "@/db/schema"
import type { ParcelCarrier } from "./lib/carriers"
import { providerFor, type Provider, type TrackResult } from "./lib/providers"
import { nextCheck, type ParcelStatus } from "./lib/status"

// The automatic check: asks the parcel's carrier (lib/providers) and writes
// what it said. Network calls happen outside any database transaction. Runs as
// the viewer (the owner in the app, or osbot's actAs(owner)), so RLS scopes it.
//
// The background job is osbot's: once a minute it calls POST
// parcels/refresh, which checks the parcels whose next_check_at has come
// (refreshDue), a few at a time and one per carrier per round (DHL allows
// one call every 5 seconds). nextCheck (lib/status.ts) sets the pace.

/** A carrier answer is given up on after this long; the next check tries again. */
export const TIMEOUT_MS = 8000
/** Parcels checked per round at most. */
export const PER_ROUND = 5
/** "Check now" again only after this long. */
export const MIN_MANUAL_GAP_MS = 60_000

export type Fetcher = typeof fetch

/** What a check needs from the row. */
export type CheckRow = {
  id: string
  trackingNumber: string
  carrier: ParcelCarrier
  status: ParcelStatus
  manual: boolean
  pickupPoint: string
  pickupUntil: string | null
  failures: number
  createdAt: Date
  statusChangedAt: Date
  archivedAt: Date | null
}

const checkColumns = {
  id: p.id,
  trackingNumber: p.trackingNumber,
  carrier: p.carrier,
  status: p.status,
  manual: p.manual,
  pickupPoint: p.pickupPoint,
  pickupUntil: p.pickupUntil,
  failures: p.failures,
  createdAt: p.createdAt,
  statusChangedAt: p.statusChangedAt,
  archivedAt: p.archivedAt,
}

/** How far along a status is: the owner's "Picked up" isn't undone by a carrier still saying "Ready". */
const PROGRESS: Record<ParcelStatus, number> = {
  pending: 0,
  in_transit: 1,
  exception: 1,
  out_for_delivery: 2,
  ready_for_pickup: 3,
  delivered: 4,
  returned: 4,
}

/** Only the owner's own parcels app, never a registered user's, may spend the owner's carrier keys. */
export async function trackingProvider(carrier: ParcelCarrier, env: Record<string, string | undefined> = process.env): Promise<Provider | null> {
  const provider = providerFor(carrier, env)
  if (!provider) return null
  return (await hasModule("parcels")) ? provider : null
}

/** Writes a carrier answer (or failure) onto the parcel. Exported for the tests. */
export async function applyResult(tx: Tx, row: CheckRow, provider: Provider, result: TrackResult, now: Date) {
  if (!result.ok) {
    const failures = Math.min(row.failures + 1, 1000)
    let next = nextCheck({ ...row, failures, now, minIntervalMs: provider.minIntervalMs })
    if (next && result.reason === "rate_limited") next = new Date(Math.max(next.getTime(), now.getTime() + 60 * 60_000))
    if (next && result.reason === "rejected") next = new Date(Math.max(next.getTime(), now.getTime() + 6 * 60 * 60_000))
    await tx
      .update(p)
      .set({ failures, checkError: result.message.slice(0, 300), lastCheckedAt: now, nextCheckAt: next })
      .where(eq(p.id, row.id))
    return { changed: false, status: row.status }
  }
  // The owner's own status stands until the carrier catches up with it.
  const keepOwn = row.manual && PROGRESS[result.status] < PROGRESS[row.status]
  const status = keepOwn ? row.status : result.status
  const changed = status !== row.status
  const statusChangedAt = changed ? now : row.statusChangedAt
  const archive = changed && status === "delivered" && !row.archivedAt
  await tx
    .update(p)
    .set({
      status,
      statusText: result.statusText.slice(0, 300),
      statusChangedAt,
      manual: keepOwn,
      pickupPoint: (result.pickupPoint ?? row.pickupPoint).slice(0, 200),
      pickupUntil: result.pickupUntil ?? row.pickupUntil,
      expectedOn: result.expectedOn,
      failures: 0,
      checkError: "",
      lastCheckedAt: now,
      nextCheckAt: nextCheck({ ...row, status, statusChangedAt, failures: 0, now, minIntervalMs: provider.minIntervalMs }),
      ...(archive ? { archivedAt: now } : {}),
    })
    .where(eq(p.id, row.id))
  await tx.delete(e).where(and(eq(e.parcelId, row.id), eq(e.source, "carrier")))
  const events = result.events.slice(0, 200)
  if (events.length) {
    await tx.insert(e).values(
      events.map((ev, position) => ({
        parcelId: row.id,
        source: "carrier" as const,
        day: ev.day,
        time: ev.time,
        status: ev.status,
        text: (ev.text || "—").slice(0, 300),
        location: ev.location.slice(0, 200),
        position,
      })),
    )
  }
  return { changed, status }
}

/**
 * Checks one parcel now. Returns null when it isn't tracked automatically
 * (manual carrier, no key): its next_check_at is cleared then.
 */
export async function checkParcel(id: string, { now = new Date(), fetch: fetcher = fetch, env = process.env as Record<string, string | undefined> } = {}) {
  const row = await asViewer(async (tx) => (await tx.select(checkColumns).from(p).where(eq(p.id, id)))[0] ?? null)
  if (!row) return null
  const provider = await trackingProvider(row.carrier, env)
  if (!provider) {
    await asViewer((tx) => tx.update(p).set({ nextCheckAt: null }).where(eq(p.id, id)))
    return null
  }
  let result: TrackResult
  try {
    result = await provider.track(row.trackingNumber, { env, fetch: fetcher, timeoutMs: TIMEOUT_MS })
  } catch (error) {
    console.warn("parcels: check failed:", error instanceof Error ? error.message : error)
    result = { ok: false, reason: "unavailable", message: "The carrier couldn't be reached. It's checked again later." }
  }
  return asViewer((tx) => applyResult(tx, row, provider, result, now))
}

/**
 * The background round: checks parcels whose next check has come, oldest
 * first, at most PER_ROUND and one per carrier; the rest wait for the next
 * round. Archived parcels and manual carriers are skipped (and unscheduled).
 */
export async function refreshDue({ now = new Date(), fetch: fetcher = fetch, env = process.env as Record<string, string | undefined> } = {}) {
  const due = await asViewer((tx) =>
    tx
      .select({ id: p.id, carrier: p.carrier })
      .from(p)
      .where(and(lte(p.nextCheckAt, now), isNull(p.archivedAt)))
      .orderBy(asc(p.nextCheckAt))
      .limit(50),
  )
  const seen = new Set<ParcelCarrier>()
  const picked = due.filter((d) => (seen.has(d.carrier) ? false : (seen.add(d.carrier), true))).slice(0, PER_ROUND)
  let checked = 0
  let changed = 0
  for (const { id } of picked) {
    const r = await checkParcel(id, { now, fetch: fetcher, env })
    if (r) checked++
    if (r?.changed) changed++
  }
  return { due: due.length, checked, changed }
}
