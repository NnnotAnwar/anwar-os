import "server-only"
import { gt, inArray } from "drizzle-orm"
import { z } from "zod"
import { asViewer } from "@/core/auth"
import { parcelsParcels as p } from "@/db/schema"
import { deliveredKeys, recordDeliveries } from "@/modules/osbot/deliveries"
import { activeParcels, parcelColumns, setStatus, toParcel } from "./actions"
import { ownerToday } from "./lib/dates"
import { NOTIFY, type ParcelStatus } from "./lib/status"
import { cardLine } from "./lib/summary"
import type { Parcel } from "./schema"
import { refreshDue } from "./tracking"

// What osbot needs from parcels: the background check (POST parcels/refresh,
// once a minute), the "status changed" cards (one per parcel and status,
// osbot_deliveries kind "parcel", key `<parcel id>:<status>`), ✓ Picked up
// from a card, and /parcels. Runs inside actAs(owner) (the osbot API
// wrapper), so RLS scopes everything to the owner.

function baseUrl() {
  return (process.env.BETTER_AUTH_URL ?? "").replace(/\/+$/, "")
}

/** A change older than this isn't announced anymore (the bot was down for days). */
export const ANNOUNCE_WITHIN_MS = 3 * 24 * 3600_000

export const KEY = /^([0-9a-f-]{36}):([a-z_]{1,20})$/

export type BotParcel = {
  id: string
  title: string
  carrierLabel: string
  numberLabel: string
  status: ParcelStatus
  statusLabel: string
  /** "Ready for pickup at Z-BOX Anděl · until 28 Dec": the card's line after the title. */
  line: string
  /** The carrier's own words, when they add something (no pickup point to show). */
  detail: string
  trackUrl: string | null
  url: string
  /** ✓ Picked up makes sense: not delivered or returned. */
  open: boolean
}

export function botParcel(parcel: Parcel, today: string): BotParcel {
  const showText = parcel.statusText && !(parcel.status === "ready_for_pickup" && parcel.pickupPoint)
  return {
    id: parcel.id,
    title: parcel.title,
    carrierLabel: parcel.carrierLabel,
    numberLabel: parcel.numberLabel,
    status: parcel.status,
    statusLabel: parcel.statusLabel,
    line: cardLine(parcel, today),
    detail: showText ? parcel.statusText.slice(0, 300) : "",
    trackUrl: parcel.trackUrl,
    url: `${baseUrl()}/app/parcels/${parcel.id}`,
    open: !["delivered", "returned"].includes(parcel.status),
  }
}

/** POST parcels/refresh: one background round (tracking.ts). */
export async function refresh() {
  return refreshDue()
}

export type ParcelUpdates = { items: (BotParcel & { key: string })[] }

/** Status changes not announced yet: the current status of each parcel, changed in the last 3 days. */
export async function updatesDue(timezone: string, now = new Date()): Promise<ParcelUpdates> {
  const today = ownerToday(timezone, now)
  const rows = await asViewer((tx) =>
    tx
      .select(parcelColumns)
      .from(p)
      .where(gt(p.statusChangedAt, new Date(now.getTime() - ANNOUNCE_WITHIN_MS))),
  )
  const candidates = rows.filter((r) => NOTIFY.includes(r.status)).map((r) => ({ row: r, key: `${r.id}:${r.status}` }))
  const sent = await deliveredKeys("parcel", candidates.map((c) => c.key))
  return {
    items: candidates
      .filter((c) => !sent.has(c.key))
      .sort((a, b) => a.row.statusChangedAt.getTime() - b.row.statusChangedAt.getTime())
      .map(({ row, key }) => ({ ...botParcel(toParcel(row), today), key })),
  }
}

export const ackUpdatesInput = z.object({ keys: z.array(z.string().regex(KEY, "Expected <parcel id>:<status>.")).min(1).max(200) })

/** Records cards as sent. Keys of parcels the owner can't see are skipped; repeats are no-ops. */
export async function ackUpdates({ keys }: z.infer<typeof ackUpdatesInput>): Promise<{ acked: number }> {
  const idOf = (key: string) => KEY.exec(key)![1]!
  const ids = [...new Set(keys.map(idOf))]
  const visible = await asViewer((tx) => tx.select({ id: p.id }).from(p).where(inArray(p.id, ids)))
  const mine = new Set(visible.map((v) => v.id))
  return { acked: await recordDeliveries("parcel", keys.filter((k) => mine.has(idOf(k)))) }
}

export const pickedUpInput = z.object({ id: z.uuid() })

/** ✓ Picked up from a card or /parcels: done and archived. */
export async function pickedUp({ id }: z.infer<typeof pickedUpInput>, timezone: string) {
  const parcel = await setStatus({ id, status: "delivered" })
  return botParcel(parcel, ownerToday(timezone, new Date()))
}

/** /parcels: what's on the way and waiting, ready for pickup first. */
export async function listForBot() {
  const { today, parcels } = await activeParcels()
  return { items: parcels.map((x) => botParcel(x, today)), url: `${baseUrl()}/app/parcels` }
}
