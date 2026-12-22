import type { Departure } from "./board"
import { modeEmoji } from "./modes"

// What's still to come and how to say it: "in 4 min", "+1", "🚋 22 Bílá Hora
// · 4 min (+1)". Minutes are worked out from the departure time and the
// clock of whoever shows them (the server, the phone), never taken from
// Golemio's "minutes" field, so a board cached for half a minute still counts
// down right. Pure.

/** A departure that left this long ago still shows as "now" (it may be at the stop). */
const GRACE_MS = 30_000
/** From this many minutes on, the clock time reads better than "in 75 min". */
export const CLOCK_FROM_MINUTES = 60

/** Whole minutes from `now` until `at`; 0 for anything already due. */
export function minutesUntil(at: string, now: Date): number {
  return Math.max(0, Math.floor((Date.parse(at) - now.getTime()) / 60_000))
}

/**
 * The departures still to come, soonest first: those gone more than half a
 * minute ago are dropped, `lines` (when given) keeps only those lines, and at
 * most `limit` are returned.
 */
export function upcoming(departures: readonly Departure[], now: Date, { lines = [], limit = 20 }: { lines?: readonly string[]; limit?: number } = {}): Departure[] {
  const only = new Set(lines.map((l) => l.trim().toUpperCase()).filter(Boolean))
  const from = now.getTime() - GRACE_MS
  return departures
    .filter((d) => Date.parse(d.at) >= from && (only.size === 0 || only.has(d.line.toUpperCase())))
    .sort((a, b) => a.at.localeCompare(b.at))
    .slice(0, limit)
}

/** "14:05" in `timeZone`. */
export function clockTime(at: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(at))
}

/** "now", "4 min", or "14:05" an hour or more ahead. */
export function whenLabel(at: string, now: Date, timeZone: string): string {
  const minutes = minutesUntil(at, now)
  if (minutes === 0) return "now"
  if (minutes >= CLOCK_FROM_MINUTES) return clockTime(at, timeZone)
  return `${minutes} min`
}

/** "in 4 min" / "now" / "at 14:05": for screen readers and the widget's longer form. */
export function whenPhrase(at: string, now: Date, timeZone: string): string {
  const minutes = minutesUntil(at, now)
  if (minutes === 0) return "now"
  if (minutes >= CLOCK_FROM_MINUTES) return `at ${clockTime(at, timeZone)}`
  return `in ${minutes} min`
}

/** "+3" late, "−1" early (a real minus sign), null on time or without live data. */
export function delayLabel(delay: number | null): string | null {
  if (delay === null || delay === 0) return null
  return delay > 0 ? `+${delay}` : `−${Math.abs(delay)}`
}

/** osbot's line: "🚋 22 Bílá Hora · 4 min (+1)". */
export function botLine(d: Departure, now: Date, timeZone: string): string {
  const delay = delayLabel(d.delay)
  return `${modeEmoji[d.mode]} ${d.line} ${d.headsign} · ${whenLabel(d.at, now, timeZone)}${delay ? ` (${delay})` : ""}`
}

/** Minutes since midnight in `timeZone`, for the stops' time windows. */
export function minuteOfDay(now: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now)
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0)
  return get("hour") * 60 + get("minute")
}

/**
 * Whether a stop shows on Today at `minute` (minutes since midnight): no
 * window = always; 06:00–10:00 = from 06:00 up to 09:59; 22:00–02:00 wraps
 * past midnight.
 */
export function inWindow(window: { showFrom: number | null; showUntil: number | null }, minute: number): boolean {
  const { showFrom: from, showUntil: until } = window
  if (from === null || until === null || from === until) return true
  return from < until ? minute >= from && minute < until : minute >= from || minute < until
}

/** "06:00" ↔ 360. */
export function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number)
  return h! * 60 + m!
}

export function fromMinutes(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`
}
