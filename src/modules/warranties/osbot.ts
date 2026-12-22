import "server-only"
import { inArray } from "drizzle-orm"
import { z } from "zod"
import { asViewer } from "@/core/auth"
import { warrantiesItems as w } from "@/db/schema"
import { formatMoney } from "@/modules/budget/lib/money"
import { deliveredKeys, recordDeliveries } from "@/modules/osbot/deliveries"
import { actions, itemColumns, itemsOf, WarrantyInputError } from "./actions"
import { daysBetween, formatDate, formatShortDate, ownerClock } from "./lib/dates"
import { candidateKeys, dueReminders, REMINDER_KEY, REMINDER_TIME } from "./lib/reminders"
import type { WarrantyItem } from "./schema"

// What osbot needs from warranties: the reminder cards due now (one per
// purchase, at 10:00 in the owner's clock 30 and 7 days before its warranty
// ends, late once if the bot was down) and /warranty <name>, which finds a
// purchase and shows its dates with the receipt. Runs inside actAs(owner)
// (the osbot API wrapper), so RLS scopes everything to the owner. The schedule
// itself is pure: lib/reminders.ts. Never offered in inline mode.

function baseUrl() {
  return (process.env.BETTER_AUTH_URL ?? "").replace(/\/+$/, "")
}

const itemUrl = (id: string) => `${baseUrl()}/app/warranties/${id}`
/** The receipt's page in Files, with its preview (behind the owner's sign-in; never a public or presigned URL). */
const fileUrl = (id: string) => `${baseUrl()}/app/files/file/${id}`

export type WarrantyReminder = {
  id: string
  name: string
  shop: string
  endsOn: string
  /** "14 Jan 2027". */
  dateLabel: string
  /** Days from today to the last covered day. */
  daysLeft: number
  /** 30 or 7 days before the end. */
  stage: number
  /** True when the bot missed the day and sends it now. */
  late: boolean
  /** "14 Dec", for "Meant for 14 Dec". */
  sendLabel: string
  /** "Bought 14 Jan 2025 · 12 990 Kč". */
  purchaseLabel: string
  receiptUrl: string | null
  /** What warranties/reminders/ack takes once sent. */
  key: string
  url: string
}

export type WarrantyRemindersDue = { today: string; time: string; reminderTime: string; items: WarrantyReminder[]; url: string }

function purchaseLabel(item: Pick<WarrantyItem, "purchasedOn" | "price">) {
  return [`Bought ${formatDate(item.purchasedOn)}`, item.price ? formatMoney(item.price.minor, item.price.currency) : null].filter(Boolean).join(" · ")
}

/** The reminder cards due now that osbot hasn't sent yet. Nothing is marked sent until reminders/ack. */
export async function remindersDue(timezone: string, now = new Date()): Promise<WarrantyRemindersDue> {
  const clock = ownerClock(timezone, now)
  const items = await asViewer(async (tx) => {
    const rows = await tx.select(itemColumns).from(w)
    const list = await itemsOf(tx, rows, clock.today)
    const fromOf = new Map(rows.map((r) => [r.id, r.remindersFrom]))
    return list.map((item) => ({ ...item, remindersFrom: fromOf.get(item.id)!, claimed: item.status.tone === "claimed" }))
  })
  const sent = await deliveredKeys("warranty", items.flatMap(candidateKeys))
  const cards = dueReminders(items, clock, sent).map(({ item, ...due }) => ({
    id: item.id,
    name: item.name,
    shop: item.shop,
    endsOn: item.endsOn,
    dateLabel: formatDate(item.endsOn),
    daysLeft: daysBetween(clock.today, item.endsOn),
    stage: due.stage,
    late: due.late,
    sendLabel: formatShortDate(due.sendOn),
    purchaseLabel: purchaseLabel(item),
    receiptUrl: item.receipt ? fileUrl(item.receipt.id) : null,
    key: due.key,
    url: itemUrl(item.id),
  }))
  return { ...clock, reminderTime: REMINDER_TIME, items: cards, url: `${baseUrl()}/app/warranties` }
}

export const ackRemindersInput = z.object({
  keys: z.array(z.string().regex(REMINDER_KEY, "Expected <item id>:<ends on>:<30|7>.")).min(1).max(200),
})

/** Records cards as sent. Keys of purchases the owner can't see are skipped; repeats are no-ops. */
export async function ackReminders({ keys }: z.infer<typeof ackRemindersInput>): Promise<{ acked: number }> {
  const idOf = (key: string) => REMINDER_KEY.exec(key)![1]!
  const ids = [...new Set(keys.map(idOf))]
  const visible = await asViewer((tx) => tx.select({ id: w.id }).from(w).where(inArray(w.id, ids)))
  const mine = new Set(visible.map((v) => v.id))
  const acked = await recordDeliveries("warranty", keys.filter((k) => mine.has(idOf(k))))
  return { acked }
}

/** One purchase as /warranty shows it. */
export type BotWarranty = {
  id: string
  name: string
  shop: string
  /** "Bought 14 Jan 2025 · 12 990 Kč". */
  purchaseLabel: string
  /** "14 Jan 2027". */
  endsLabel: string
  /** "2 years", "Custom end date". */
  periodLabel: string
  tone: WarrantyItem["status"]["tone"]
  /** "Under warranty", "Ends in 12 days", "Expired", "Claim open"… */
  statusLabel: string
  /** "Until 14 Jan 2027 · 1 year 2 months left". */
  statusDetail: string
  serialNumber: string
  receiptUrl: string | null
  /** Other linked files (invoice, manual…). */
  otherFiles: number
  url: string
}

function toBot(item: WarrantyItem): BotWarranty {
  return {
    id: item.id,
    name: item.name,
    shop: item.shop,
    purchaseLabel: purchaseLabel(item),
    endsLabel: formatDate(item.endsOn),
    periodLabel: item.periodLabel,
    tone: item.status.tone,
    statusLabel: item.status.label,
    statusDetail: item.status.detail,
    serialNumber: item.serialNumber,
    receiptUrl: item.receipt ? fileUrl(item.receipt.id) : null,
    otherFiles: item.fileCount - (item.receipt ? 1 : 0),
    url: itemUrl(item.id),
  }
}

export const lookupInput = z.object({ q: z.string().trim().max(100, "That's too long to look for.").default("") })

/** A match in a list: a button opens its card. */
export type LookupSummary = { id: string; name: string; meta: string; url: string }

export type Lookup =
  | { kind: "item"; item: BotWarranty }
  | { kind: "matches"; query: string; items: LookupSummary[]; more: number; url: string }
  | { kind: "none"; query: string; url: string }
  | { kind: "overview"; items: LookupSummary[]; active: number; ending: number; url: string }

/** Matches shown by name; the rest is a count. */
const SHOWN = 8

const summary = (item: WarrantyItem): LookupSummary => ({
  id: item.id,
  name: item.name,
  meta: [item.shop, item.status.label].filter(Boolean).join(" · "),
  url: itemUrl(item.id),
})

/** /warranty <name>: one card, the matches, or (without a name) what's under warranty, ending soonest first. */
export async function lookup({ q }: z.infer<typeof lookupInput>): Promise<Lookup> {
  const url = `${baseUrl()}/app/warranties`
  if (!q) {
    const { items } = await actions.list.handler({ view: "active", limit: 500 })
    return { kind: "overview", items: items.slice(0, SHOWN).map(summary), active: items.length, ending: items.filter((i) => i.status.tone === "ending").length, url }
  }
  const { items } = await actions.list.handler({ query: q, view: "all", limit: 50 })
  const exact = items.filter((i) => i.name.toLowerCase() === q.toLowerCase())
  const pick = exact.length === 1 ? exact[0] : items.length === 1 ? items[0] : undefined
  if (pick) return { kind: "item", item: toBot(pick) }
  if (!items.length) return { kind: "none", query: q, url }
  return { kind: "matches", query: q, items: items.slice(0, SHOWN).map(summary), more: Math.max(0, items.length - SHOWN), url }
}

export const cardInput = z.object({ id: z.uuid() })

/** One purchase's card (a button on the matches list). */
export async function card({ id }: z.infer<typeof cardInput>): Promise<Lookup> {
  const item = await actions.get.handler({ id })
  if (!item) throw new WarrantyInputError("That purchase doesn't exist anymore.")
  return { kind: "item", item: toBot(item) }
}

export { WarrantyInputError }
