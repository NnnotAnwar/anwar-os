import "server-only"
import { and, asc, gte, inArray, lte } from "drizzle-orm"
import { z } from "zod"
import { asViewer } from "@/core/auth"
import { tripsTrips as tr } from "@/db/schema"
import { deliveredKeys, recordDeliveries } from "@/modules/osbot/deliveries"
import { actions, tripColumns, tripUrl } from "./actions"
import { addDaysIso, formatDay, formatRange, ownerClock } from "./lib/dates"
import { firstItem, itemKindEmoji, timeLabel } from "./lib/itinerary"
import { departureReminder, REMINDER_KEY, REMINDER_TIME, reminderKey } from "./lib/reminders"
import { effectiveStatus } from "./lib/status"

// What osbot needs from trips: the "you leave tomorrow" card (18:00 in the
// owner's clock on the evening before the first day; late until noon on the
// day if the bot was down) with packing progress, the first item of the plan
// and the documents check's warnings. Runs inside actAs(owner) (the osbot API
// wrapper), so RLS scopes everything to the owner. The schedule is pure:
// lib/reminders.ts. The brief's trip line is the module's `today` action.

function baseUrl() {
  return (process.env.BETTER_AUTH_URL ?? "").replace(/\/+$/, "")
}

export type TripReminder = {
  id: string
  name: string
  /** "Lisbon · Porto". */
  destinations: string
  startsOn: string
  /** "1–8 May 2027". */
  dateLabel: string
  /** True when the bot missed the evening and sends it on the day. */
  late: boolean
  packing: { packed: number; total: number }
  /** The plan's first item: "Sat 1 May · 07:15 · 🚆 Flight PRG → LIS". */
  first: { emoji: string; title: string; day: string; dayLabel: string; time: string; address: string; bookingRef: string } | null
  /** Documents that expire too soon (warn) or before/during the trip (bad); names and dates only. */
  documents: { name: string; tone: "warn" | "bad"; message: string }[]
  /** What trips/reminders/ack takes once sent. */
  key: string
  url: string
}

export type TripRemindersDue = { today: string; time: string; reminderTime: string; items: TripReminder[]; url: string }

/** The departure cards due now that osbot hasn't sent yet. Nothing is marked sent until reminders/ack. */
export async function remindersDue(timezone: string, now = new Date()): Promise<TripRemindersDue> {
  const clock = ownerClock(timezone, now)
  // Only trips leaving today or tomorrow can be due.
  const rows = await asViewer((tx) =>
    tx
      .select(tripColumns)
      .from(tr)
      .where(and(gte(tr.startsOn, clock.today), lte(tr.startsOn, addDaysIso(clock.today, 1))))
      .orderBy(asc(tr.startsOn), asc(tr.name)),
  )
  const sent = await deliveredKeys("trip", rows.map(reminderKey))
  const due = rows.flatMap((row) => {
    const reminder = departureReminder({ id: row.id, startsOn: row.startsOn, status: effectiveStatus(row, clock.today) }, clock, sent)
    return reminder ? [{ row, reminder }] : []
  })
  const items: TripReminder[] = []
  for (const { row, reminder } of due) {
    const trip = await actions.get.handler({ id: row.id })
    if (!trip) continue
    const first = firstItem(trip.items)
    items.push({
      id: trip.id,
      name: trip.name,
      destinations: trip.destinations.map((d) => d.name).join(" · "),
      startsOn: trip.startsOn,
      dateLabel: formatRange(trip.startsOn, trip.endsOn),
      late: reminder.late,
      packing: { packed: trip.packing.packed, total: trip.packing.total },
      first: first && {
        emoji: itemKindEmoji[first.kind],
        title: first.title,
        day: first.day,
        dayLabel: formatDay(first.day),
        time: timeLabel(first),
        address: first.address,
        bookingRef: first.bookingRef,
      },
      documents: trip.documents.documents.flatMap((d) => (d.tone === "ok" ? [] : [{ name: d.name, tone: d.tone, message: d.message }])),
      key: reminder.key,
      url: tripUrl(trip.id),
    })
  }
  return { today: clock.today, time: clock.time, reminderTime: REMINDER_TIME, items, url: `${baseUrl()}/app/trips` }
}

export const ackRemindersInput = z.object({
  keys: z.array(z.string().regex(REMINDER_KEY, "Expected <trip id>:<starts on>.")).min(1).max(200),
})

/** Records cards as sent. Keys of trips the owner can't see are skipped; repeats are no-ops. */
export async function ackReminders({ keys }: z.infer<typeof ackRemindersInput>): Promise<{ acked: number }> {
  const idOf = (key: string) => REMINDER_KEY.exec(key)![1]!
  const ids = [...new Set(keys.map(idOf))]
  const visible = await asViewer((tx) => tx.select({ id: tr.id }).from(tr).where(inArray(tr.id, ids)))
  const mine = new Set(visible.map((v) => v.id))
  const acked = await recordDeliveries("trip", keys.filter((k) => mine.has(idOf(k))))
  return { acked }
}
