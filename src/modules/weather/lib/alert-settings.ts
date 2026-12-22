// When osbot may send a rain or air alert: the owner's alert windows (per
// weekday group), an hour before a calendar event with a place, never in
// quiet hours, never on a muted day. Pure, shared by the server, the settings
// card and the tests.
import { z } from "zod"

/** No alert in these hours, whatever the windows say (evening to morning). */
export const QUIET_FROM = "22:00"
export const QUIET_UNTIL = "07:00"
/** An event with a location opens a window this long before it starts. */
export const EVENT_LEAD_MINUTES = 60
/** Windows per weekday group. */
export const MAX_WINDOWS = 3

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM")

export const timeWindow = z
  .object({ from: hhmm, to: hhmm })
  .refine((w) => w.from < w.to, { message: "A window ends after it starts", path: ["to"] })
export type TimeWindow = z.infer<typeof timeWindow>

const windows = z
  .array(timeWindow)
  .max(MAX_WINDOWS, `At most ${MAX_WINDOWS} windows`)
  .transform((ws) => [...ws].sort((a, b) => a.from.localeCompare(b.from)))

export const alertSettingsInput = z.object({
  /** Rain, snow and storm alerts. */
  enabled: z.boolean(),
  /** Bad-air alerts (also only in the windows). */
  air: z.boolean(),
  /** Monday to Friday. */
  weekdays: windows,
  /** Saturday and Sunday. */
  weekend: windows,
  /** Also from an hour before a calendar event that has a location. */
  beforeEvents: z.boolean(),
})
export type AlertSettingsInput = z.infer<typeof alertSettingsInput>
export type AlertSettings = AlertSettingsInput & {
  /** "Mute today" from a Telegram alert: no alerts on this day (the owner's). */
  mutedOn: string | null
}

export const DEFAULT_ALERT_SETTINGS: AlertSettings = {
  enabled: true,
  air: true,
  weekdays: [
    { from: "07:00", to: "09:30" },
    { from: "16:00", to: "20:00" },
  ],
  weekend: [],
  beforeEvents: true,
  mutedOn: null,
}

/** The owner's day and time: "2026-12-22", "16:40" and the ISO weekday (1 = Monday … 7 = Sunday). */
export type Clock = { date: string; time: string; weekday: number }

/** The owner's clock at `now` in `timeZone`. */
export function clockAt(now: Date, timeZone: string): Clock {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  )
  const date = `${parts.year}-${parts.month}-${parts.day}`
  const day = new Date(`${date}T00:00:00Z`).getUTCDay()
  return { date, time: `${parts.hour}:${parts.minute}`, weekday: day === 0 ? 7 : day }
}

export const isQuiet = (time: string) => time >= QUIET_FROM || time < QUIET_UNTIL

export const isWeekend = (weekday: number) => weekday >= 6

/** An upcoming calendar event, as the server found it. */
export type UpcomingEvent = { title: string; location: string; allDay: boolean; /** "17:30", owner's time. */ time: string; /** From now. */ minutes: number }

/** Why an alert may go out now: inside a window, or before an event (named on the card). */
export type AlertReason = { kind: "window"; window: TimeWindow } | { kind: "event"; event: UpcomingEvent }

/**
 * Whether osbot may alert now, and why; null when it may not (off, muted
 * today, quiet hours, or outside every window). An event with a location
 * starting within EVENT_LEAD_MINUTES wins over a plain window, so the card
 * can say what it's for.
 */
export function alertReason(settings: Pick<AlertSettings, "weekdays" | "weekend" | "beforeEvents" | "mutedOn">, clock: Clock, events: readonly UpcomingEvent[] = []): AlertReason | null {
  if (settings.mutedOn === clock.date || isQuiet(clock.time)) return null
  if (settings.beforeEvents) {
    const event = events
      .filter((e) => !e.allDay && e.location.trim() && e.minutes > 0 && e.minutes <= EVENT_LEAD_MINUTES)
      .sort((a, b) => a.minutes - b.minutes)[0]
    if (event) return { kind: "event", event }
  }
  const group = isWeekend(clock.weekday) ? settings.weekend : settings.weekdays
  const window = group.find((w) => clock.time >= w.from && clock.time < w.to)
  return window ? { kind: "window", window } : null
}

/** "Before Dentist at 17:30 · Vinohradská 12", the line under an alert sent for an event. */
export function eventNote(e: UpcomingEvent) {
  const cut = (s: string) => (s.trim().length > 60 ? `${s.trim().slice(0, 59)}…` : s.trim())
  return `Before ${cut(e.title)} at ${e.time} · ${cut(e.location)}`
}

/** "07:00–09:30, 16:00–20:00", or "none". */
export function windowsLabel(ws: readonly TimeWindow[]) {
  return ws.length ? ws.map((w) => `${w.from}–${w.to}`).join(", ") : "none"
}
