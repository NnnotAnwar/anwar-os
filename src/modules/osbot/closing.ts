import "server-only"
import { desc, sql } from "drizzle-orm"
import { z } from "zod"
import { asViewer } from "@/core/auth"
import { InternalApiError } from "@/core/internal-api"
import { notesNotes as n } from "@/db/schema"
import { workShiftOn, type WorkShift } from "@/modules/calendar/work-days"
import { actions as notes } from "@/modules/notes/actions"
import { findTasks, resetTasks, toggleTask } from "@/modules/notes/lib/checklist"
import { deliveredKeys, recordDeliveries } from "./deliveries"
import { dailySlot, ownerClock } from "./lib/schedule"

// The closing checklist: the "- [ ]" items of the note "Закрытие смены", sent
// by osbot at CLOSING_TIME on a work day (a Work event in the calendar that
// day), once (osbot_deliveries "closing"). Sending starts the list over: the
// note's ticks are cleared on ack, and a tap in Telegram ticks the item in the
// note itself, so the app and the chat show the same list.

export const CLOSING_TIME = "22:20"
/** Still sent this long after CLOSING_TIME (a restart at 22:20), then not that day. */
const WINDOW_MINUTES = 100
/** The note it reads, by title (any case). */
export const CLOSING_NOTE_TITLE = "Закрытие смены"

const isoDate = z.iso.date("Use a date like 2026-12-11.")

/** "Fri 11 Dec" for a day. */
const dayLabel = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`))

function baseUrl() {
  return (process.env.BETTER_AUTH_URL ?? "http://localhost:3000").replace(/\/+$/, "")
}

type ClosingNote = { id: string; title: string; body: string }

/** The checklist note: titled CLOSING_NOTE_TITLE (any case), the most recently edited if there are two. */
async function closingNote(): Promise<ClosingNote | null> {
  const [row] = await asViewer((tx) =>
    tx
      .select({ id: n.id, title: n.title, body: n.body })
      .from(n)
      .where(sql`lower(trim(${n.title})) = lower(${CLOSING_NOTE_TITLE}) and ${n.deletedAt} is null`)
      .orderBy(desc(n.updatedAt))
      .limit(1),
  )
  return row ?? null
}

export type ClosingCard = {
  date: string
  label: string
  shift: WorkShift | null
  /** False when there's no note to read: `hint` says how to make one. */
  ready: boolean
  hint: string | null
  items: { line: number; text: string; done: boolean }[]
  done: number
  total: number
  url: string | null
}

function card(date: string, shift: WorkShift | null, note: ClosingNote | null, body?: string): ClosingCard {
  const items = note ? findTasks(body ?? note.body).map(({ line, text, done }) => ({ line, text, done })) : []
  const ready = items.length > 0
  return {
    date,
    label: dayLabel(date),
    shift,
    ready,
    hint: ready
      ? null
      : note
        ? `The note “${note.title}” has no checklist yet: add lines like “- [ ] Lights off”.`
        : `Make a note titled “${CLOSING_NOTE_TITLE}” with lines like “- [ ] Lights off”: those are the list.`,
    items,
    done: items.filter((i) => i.done).length,
    total: items.length,
    url: note ? `${baseUrl()}/app/notes/${note.id}` : null,
  }
}

/** The list as it stands now (for /closing), on the owner's today. */
export async function closingCard(timezone: string, now = new Date()): Promise<ClosingCard> {
  const { today } = ownerClock(now, timezone)
  const [note, shift] = await Promise.all([closingNote(), workShiftOn(today, timezone)])
  return card(today, shift, note)
}

export type ClosingDue = { due: boolean; date: string; card: ClosingCard | null }

/** Whether to send it now: inside its window on a work day, not sent yet, and there's a list. Fresh (unticked). */
export async function closingDue(timezone: string, now = new Date()): Promise<ClosingDue> {
  const slot = dailySlot(now, timezone, CLOSING_TIME, WINDOW_MINUTES)
  const none: ClosingDue = { due: false, date: slot.date, card: null }
  if (slot.state !== "due") return none
  if ((await deliveredKeys("closing", [slot.date])).has(slot.date)) return none
  const shift = await workShiftOn(slot.date, timezone)
  if (!shift) return none
  const note = await closingNote()
  const fresh = card(slot.date, shift, note, note ? resetTasks(note.body) : undefined)
  return fresh.ready ? { due: true, date: slot.date, card: fresh } : none
}

async function saveBody(note: ClosingNote, body: string) {
  if (body !== note.body) await notes.update.handler({ id: note.id, title: note.title, body })
}

export const closingDayInput = z.object({ date: isoDate })

/** Sent: recorded once per day, and the note's ticks cleared (the list starts over). */
export async function ackClosing({ date }: z.infer<typeof closingDayInput>) {
  const acked = await recordDeliveries("closing", [date])
  const note = await closingNote()
  if (note && acked) await saveBody(note, resetTasks(note.body))
  return { acked }
}

export const closingToggleInput = z.object({ line: z.number().int().min(0).max(10_000), date: isoDate.optional() })

/** A tap on an item: ticks (or unticks) that line in the note; returns the list as it now stands. */
export async function toggleClosing({ line, date }: z.infer<typeof closingToggleInput>, timezone: string) {
  const note = await closingNote()
  if (!note) throw new InternalApiError(404, "gone", `The note “${CLOSING_NOTE_TITLE}” is gone.`)
  if (!findTasks(note.body).some((t) => t.line === line)) throw new InternalApiError(409, "changed", "The list changed in the note. Here it is as it stands now.")
  const body = toggleTask(note.body, line)
  await saveBody(note, body)
  const day = date ?? ownerClock(new Date(), timezone).today
  return card(day, await workShiftOn(day, timezone), note, body)
}

export const closingResetInput = z.object({ date: isoDate.optional() })

/** ↺ Start over: every tick in the note cleared now; returns the list. */
export async function resetClosing({ date }: z.infer<typeof closingResetInput>, timezone: string) {
  const note = await closingNote()
  if (!note) throw new InternalApiError(404, "gone", `The note “${CLOSING_NOTE_TITLE}” is gone.`)
  const body = resetTasks(note.body)
  await saveBody(note, body)
  const day = date ?? ownerClock(new Date(), timezone).today
  return card(day, await workShiftOn(day, timezone), note, body)
}
