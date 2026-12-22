import "server-only"
import { and, asc, desc, eq, isNull, or, sql, type SQL } from "drizzle-orm"
import { z } from "zod"
import { asViewer, requireViewer } from "@/core/auth"
import { defineAction } from "@/core/module"
import type { Tx } from "@/db"
import { parcelsEvents as e, parcelsParcels as p } from "@/db/schema"
import { foldedLike, likeContains } from "@/lib/sql-like"
import { recordDeliveries } from "@/modules/osbot/deliveries"
import { carrierLabels, detectCarrier, formatNumber, trackingUrl, type ParcelCarrier } from "./lib/carriers"
import { ownerToday } from "./lib/dates"
import { extractTracking, labelFrom } from "./lib/extract"
import { manualReason, providerFor } from "./lib/providers"
import { isFinal, manualLabels, statusLabel, statusRank, statusTone, type ParcelStatus } from "./lib/status"
import {
  createParcelInput,
  fromTextInput,
  listParcelsInput,
  parcelIdInput,
  setStatusInput,
  updateParcelInput,
  type CreateResult,
  type Parcel,
  type ParcelDetail,
  type ParcelEvent,
} from "./schema"
import { ParcelInputError } from "./errors"
import { checkParcel, MIN_MANUAL_GAP_MS, trackingProvider } from "./tracking"

export { ParcelInputError }

const columns = {
  id: p.id,
  trackingNumber: p.trackingNumber,
  carrier: p.carrier,
  label: p.label,
  status: p.status,
  statusText: p.statusText,
  statusChangedAt: p.statusChangedAt,
  pickupPoint: p.pickupPoint,
  pickupUntil: p.pickupUntil,
  expectedOn: p.expectedOn,
  manual: p.manual,
  lastCheckedAt: p.lastCheckedAt,
  nextCheckAt: p.nextCheckAt,
  checkError: p.checkError,
  archivedAt: p.archivedAt,
  createdAt: p.createdAt,
}

type Row = {
  id: string
  trackingNumber: string
  carrier: ParcelCarrier
  label: string
  status: ParcelStatus
  statusText: string
  statusChangedAt: Date
  pickupPoint: string
  pickupUntil: string | null
  expectedOn: string | null
  manual: boolean
  lastCheckedAt: Date | null
  nextCheckAt: Date | null
  checkError: string
  archivedAt: Date | null
  createdAt: Date
}

/** "Headphones", or "Zásilkovna Z 123 4567 890" without a label. */
export const titleOf = (row: Pick<Row, "label" | "carrier" | "trackingNumber">) =>
  row.label || `${row.carrier === "other" ? "Parcel" : carrierLabels[row.carrier]} ${formatNumber(row.carrier, row.trackingNumber)}`

export function toParcel(row: Row): Parcel {
  const auto = Boolean(providerFor(row.carrier)) && row.nextCheckAt !== null
  return {
    id: row.id,
    number: row.trackingNumber,
    numberLabel: formatNumber(row.carrier, row.trackingNumber),
    carrier: row.carrier,
    carrierLabel: carrierLabels[row.carrier],
    label: row.label,
    title: titleOf(row),
    status: row.status,
    statusLabel: statusLabel(row.status, row.pickupPoint),
    tone: statusTone[row.status],
    statusText: row.statusText,
    statusChangedAt: row.statusChangedAt.toISOString(),
    pickupPoint: row.pickupPoint,
    pickupUntil: row.pickupUntil,
    expectedOn: row.expectedOn,
    manual: row.manual,
    auto,
    trackUrl: trackingUrl(row.carrier, row.trackingNumber),
    lastCheckedAt: row.lastCheckedAt?.toISOString() ?? null,
    nextCheckAt: row.nextCheckAt?.toISOString() ?? null,
    checkError: row.checkError,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  }
}

/** Ready for pickup first (the nearest deadline first), then moving, waiting and problems; newest first within each. */
export function byUrgency(a: Parcel, b: Parcel) {
  const deadline = (x: Parcel) => (x.status === "ready_for_pickup" && x.pickupUntil) || "9999-12-31"
  return statusRank(a.status) - statusRank(b.status) || deadline(a).localeCompare(deadline(b)) || b.statusChangedAt.localeCompare(a.statusChangedAt)
}

async function viewerToday() {
  const viewer = await requireViewer()
  return ownerToday(viewer.timezone, new Date())
}

async function findRow(tx: Tx, id: string): Promise<Row | null> {
  const [row] = await tx.select(columns).from(p).where(eq(p.id, id))
  return row ?? null
}

async function requireRow(tx: Tx, id: string) {
  const row = await findRow(tx, id)
  if (!row) throw new ParcelInputError("That parcel isn't there anymore.")
  return row
}

async function eventsOf(tx: Tx, id: string): Promise<ParcelEvent[]> {
  // Newest first; within a day by time, untimed carrier rows in the carrier's order.
  return tx
    .select({ id: e.id, source: e.source, day: e.day, time: e.time, status: e.status, text: e.text, location: e.location })
    .from(e)
    .where(eq(e.parcelId, id))
    .orderBy(desc(e.day), sql`${e.time} desc nulls last`, asc(e.position), desc(e.createdAt))
    .limit(200)
}

async function detail(tx: Tx, id: string, today: string): Promise<ParcelDetail | null> {
  const row = await findRow(tx, id)
  if (!row) return null
  // What this server tracks the carrier with, for this viewer (the module is the owner's).
  const provider = await trackingProvider(row.carrier)
  return {
    ...toParcel(row),
    events: await eventsOf(tx, id),
    source: provider?.source ?? null,
    manualReason: provider ? null : manualReason(row.carrier),
    today,
  }
}

/** Telegram stays quiet about a status the owner saw happen (added, or set it themselves). */
async function markSeen(id: string, status: ParcelStatus) {
  await recordDeliveries("parcel", [`${id}:${status}`])
}

function isUniqueViolation(error: unknown) {
  const err = error as { code?: string; cause?: { code?: string } }
  return err.code === "23505" || err.cause?.code === "23505"
}

/**
 * Adds a parcel (or finds it when the number is already there), then checks
 * it once right away when its carrier is tracked automatically, so the first
 * status shows straight away. That first status is never announced in Telegram.
 */
export async function createParcel(input: z.infer<typeof createParcelInput>): Promise<CreateResult> {
  const today = await viewerToday()
  const carrier = input.carrier ?? detectCarrier(input.number)?.carrier ?? "other"
  const tracked = Boolean(await trackingProvider(carrier))
  const existing = await asViewer(async (tx) => (await tx.select({ id: p.id, archivedAt: p.archivedAt }).from(p).where(eq(p.trackingNumber, input.number)))[0])
  if (existing) {
    if (existing.archivedAt === null && input.label) {
      await asViewer((tx) => tx.update(p).set({ label: input.label }).where(and(eq(p.id, existing.id), eq(p.label, ""))))
    }
    return { parcel: (await asViewer((tx) => detail(tx, existing.id, today)))!, duplicate: true }
  }
  let id: string
  try {
    id = await asViewer(async (tx) => {
      const [row] = await tx
        .insert(p)
        .values({
          trackingNumber: input.number,
          carrier,
          label: input.label,
          pickupPoint: input.pickupPoint,
          pickupUntil: input.pickupUntil,
          nextCheckAt: tracked ? new Date() : null,
        })
        .returning({ id: p.id })
      return row!.id
    })
  } catch (error) {
    if (isUniqueViolation(error)) throw new ParcelInputError("That tracking number is already in your parcels.")
    throw error
  }
  if (tracked) await checkParcel(id)
  const parcel = (await asViewer((tx) => detail(tx, id, today)))!
  await markSeen(id, parcel.status)
  return { parcel, duplicate: false }
}

/** Sets the owner's own status (On the way, Arrived, Picked up). Picked up archives it. */
export async function setStatus({ id, status }: z.infer<typeof setStatusInput>): Promise<ParcelDetail> {
  const today = await viewerToday()
  const now = new Date()
  const result = await asViewer(async (tx) => {
    const row = await requireRow(tx, id)
    if (row.status !== status) {
      await tx
        .update(p)
        .set({
          status,
          manual: true,
          statusChangedAt: now,
          // Picked up: done, archived and not checked anymore.
          ...(status === "delivered" ? { archivedAt: row.archivedAt ?? now, nextCheckAt: null } : {}),
        })
        .where(eq(p.id, id))
      await tx.insert(e).values({ parcelId: id, source: "manual", day: today, time: null, status, text: manualLabels[status], location: "" })
    }
    return detail(tx, id, today)
  })
  await markSeen(id, status)
  return result!
}

export const actions = {
  list: defineAction({
    description:
      "The owner's parcels on the way (Zásilkovna/Packeta, Česká pošta, PPL, DPD, GLS, DHL…): tracking number, carrier, label, status (pending, in_transit, out_for_delivery, ready_for_pickup, delivered, exception, returned), pickup point and deadline, the carrier's tracking link. Ready for pickup first. Archived (picked up) ones only with includeArchived; optional text filter on the label or number.",
    kind: "read",
    input: listParcelsInput,
    handler: async ({ query, includeArchived, limit }): Promise<{ today: string; parcels: Parcel[] }> => {
      const today = await viewerToday()
      return asViewer(async (tx) => {
        const where: SQL[] = []
        if (query) where.push(or(foldedLike(p.label, likeContains(query)), foldedLike(p.trackingNumber, likeContains(query.toUpperCase().replace(/\s/g, ""))))!)
        if (!includeArchived) where.push(isNull(p.archivedAt))
        const rows = await tx
          .select(columns)
          .from(p)
          .where(where.length ? and(...where) : undefined)
          .orderBy(desc(p.createdAt))
          .limit(limit)
        return { today, parcels: rows.map(toParcel).sort((a, b) => Number(Boolean(a.archivedAt)) - Number(Boolean(b.archivedAt)) || byUrgency(a, b)) }
      })
    },
  }),

  get: defineAction({
    description: "One parcel with its full tracking history (newest first), pickup point and deadline, and whether it's tracked automatically or by hand. Null if it doesn't exist.",
    kind: "read",
    input: parcelIdInput,
    handler: async ({ id }): Promise<ParcelDetail | null> => {
      const today = await viewerToday()
      return asViewer((tx) => detail(tx, id, today))
    },
  }),

  create: defineAction({
    description:
      "Track a parcel: its tracking number (spaces are fine), an optional label (what's inside), and the carrier (packeta, ceska_posta, ppl, dpd, gls, dhl, other; detected from the number when omitted, where the format is reliable). Česká pošta is tracked automatically; Packeta and DHL when their API keys are set; others are manual (tracking link + Arrived / Picked up). Adding a number already there returns it (duplicate: true).",
    kind: "write",
    input: createParcelInput,
    handler: (input) => createParcel(input),
  }),

  addFromText: defineAction({
    description:
      "Track a parcel from a message: finds the tracking number (and the carrier, from the number or a carrier named in the text) in free text such as “Z 123 4567 890 Headphones” or a forwarded shipping email / SMS. A short message's other words become the label.",
    kind: "write",
    input: fromTextInput,
    handler: async ({ text }): Promise<CreateResult> => {
      const found = extractTracking(text)
      if (!found) throw new ParcelInputError("No tracking number there. Send it like “Z 123 4567 890 Headphones”.")
      const parsed = createParcelInput.safeParse({ number: found.number, label: labelFrom(text, found.raw).slice(0, 80), carrier: found.carrier ?? undefined })
      if (!parsed.success) throw new ParcelInputError(parsed.error.issues[0]?.message ?? "That tracking number couldn't be read.")
      return createParcel(parsed.data)
    },
  }),

  update: defineAction({
    description:
      "Change a parcel's label, tracking number, carrier, pickup point or pickup deadline (YYYY-MM-DD or null). Only the fields given change; a new number or carrier starts its tracking over.",
    kind: "write",
    input: updateParcelInput,
    handler: async ({ id, number, carrier, ...fields }): Promise<ParcelDetail> => {
      const today = await viewerToday()
      const restart = await asViewer(async (tx) => {
        const row = await requireRow(tx, id)
        const set: Partial<typeof p.$inferInsert> = {}
        for (const [key, value] of Object.entries(fields)) if (value !== undefined) Object.assign(set, { [key]: value })
        const newNumber = number !== undefined && number !== row.trackingNumber
        const newCarrier = (carrier !== undefined && carrier !== row.carrier) || (newNumber && carrier === undefined)
        if (newNumber) set.trackingNumber = number
        if (newCarrier) set.carrier = carrier ?? detectCarrier(number!)?.carrier ?? row.carrier
        const restart = newNumber || newCarrier
        if (restart) {
          const tracked = Boolean(await trackingProvider(set.carrier ?? row.carrier))
          Object.assign(set, { failures: 0, checkError: "", manual: false, nextCheckAt: tracked && !row.archivedAt ? new Date() : null })
          await tx.delete(e).where(and(eq(e.parcelId, id), eq(e.source, "carrier")))
        }
        try {
          if (Object.keys(set).length) await tx.update(p).set(set).where(eq(p.id, id))
        } catch (error) {
          if (isUniqueViolation(error)) throw new ParcelInputError("Another parcel already has that tracking number.")
          throw error
        }
        return restart && set.nextCheckAt
      })
      if (restart) await checkParcel(id)
      return (await asViewer((tx) => detail(tx, id, today)))!
    },
  }),

  setStatus: defineAction({
    description:
      "Set a parcel's status by hand: in_transit (On the way), ready_for_pickup (Arrived) or delivered (Picked up, which archives it). For carriers tracked by hand, and to mark a parcel picked up before the carrier says so. Not announced in Telegram.",
    kind: "write",
    input: setStatusInput,
    handler: (input) => setStatus(input),
  }),

  refresh: defineAction({
    description: "Check a parcel with its carrier now (automatic carriers only; at most once a minute). Returns the parcel as it is after the check.",
    kind: "write",
    input: parcelIdInput,
    handler: async ({ id }): Promise<ParcelDetail> => {
      const today = await viewerToday()
      const row = await asViewer((tx) => requireRow(tx, id))
      if (!(await trackingProvider(row.carrier))) throw new ParcelInputError("This carrier isn't tracked automatically: open its tracking page.")
      if (!row.lastCheckedAt || Date.now() - row.lastCheckedAt.getTime() >= MIN_MANUAL_GAP_MS) await checkParcel(id)
      return (await asViewer((tx) => detail(tx, id, today)))!
    },
  }),

  archive: defineAction({
    description: "Archive a parcel (it leaves the list and Today; tracking stops). Picked-up parcels are archived by themselves.",
    kind: "write",
    input: parcelIdInput,
    handler: async ({ id }) =>
      asViewer(async (tx) => {
        await requireRow(tx, id)
        await tx.update(p).set({ archivedAt: new Date(), nextCheckAt: null }).where(eq(p.id, id))
        return { archived: true }
      }),
  }),

  unarchive: defineAction({
    description: "Bring an archived parcel back to the list; tracking resumes if its carrier is automatic and it isn't finished.",
    kind: "write",
    input: parcelIdInput,
    handler: async ({ id }) => {
      const row = await asViewer((tx) => requireRow(tx, id))
      const tracked = Boolean(await trackingProvider(row.carrier)) && !isFinal(row.status)
      await asViewer((tx) => tx.update(p).set({ archivedAt: null, nextCheckAt: tracked ? new Date() : null }).where(eq(p.id, id)))
      return { archived: false }
    },
  }),

  delete: defineAction({
    description: "Permanently delete a parcel and its tracking history.",
    kind: "write",
    input: parcelIdInput,
    handler: async ({ id }) =>
      asViewer(async (tx) => {
        const deleted = await tx.delete(p).where(eq(p.id, id)).returning({ id: p.id })
        return { deleted: deleted.length }
      }),
  }),
}

/** Parcels waiting at a pickup point, or on their way (not archived), for Today and osbot's /parcels. */
export async function activeParcels(): Promise<{ today: string; parcels: Parcel[] }> {
  const today = await viewerToday()
  const rows = await asViewer((tx) => tx.select(columns).from(p).where(isNull(p.archivedAt)).orderBy(desc(p.createdAt)).limit(100))
  return { today, parcels: rows.map(toParcel).sort(byUrgency) }
}

export { columns as parcelColumns }
