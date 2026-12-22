import { describe, expect, it } from "vitest"
import {
  alertReason,
  alertSettingsInput,
  clockAt,
  DEFAULT_ALERT_SETTINGS,
  eventNote,
  isQuiet,
  windowsLabel,
  type Clock,
  type UpcomingEvent,
} from "./alert-settings"

const tuesday = (time: string): Clock => ({ date: "2026-12-22", time, weekday: 2 })
const saturday = (time: string): Clock => ({ date: "2026-12-26", time, weekday: 6 })
const event = (over: Partial<UpcomingEvent> = {}): UpcomingEvent => ({ title: "Dentist", location: "Vinohradská 12", allDay: false, time: "13:30", minutes: 40, ...over })

describe("clockAt", () => {
  it("is the owner's day, time and ISO weekday", () => {
    expect(clockAt(new Date("2026-12-22T15:40:00Z"), "Europe/Prague")).toEqual({ date: "2026-12-22", time: "16:40", weekday: 2 })
    expect(clockAt(new Date("2026-12-27T22:30:00Z"), "Europe/Prague")).toEqual({ date: "2026-12-27", time: "23:30", weekday: 7 })
  })
})

describe("alertReason", () => {
  it("allows the default weekday windows only", () => {
    const at = (t: string) => alertReason(DEFAULT_ALERT_SETTINGS, tuesday(t))?.kind ?? null
    expect(["06:59", "07:00", "09:29", "09:30", "12:00", "16:00", "19:59", "20:00"].map(at)).toEqual([
      null,
      "window",
      "window",
      null,
      null,
      "window",
      "window",
      null,
    ])
  })

  it("has no weekend windows by default, but uses the weekend's when set", () => {
    expect(alertReason(DEFAULT_ALERT_SETTINGS, saturday("08:00"))).toBeNull()
    const set = { ...DEFAULT_ALERT_SETTINGS, weekend: [{ from: "10:00", to: "18:00" }] }
    expect(alertReason(set, saturday("11:00"))).toEqual({ kind: "window", window: { from: "10:00", to: "18:00" } })
    expect(alertReason(set, tuesday("11:00"))).toBeNull()
  })

  it("opens an hour before an event with a place, and names it", () => {
    expect(alertReason(DEFAULT_ALERT_SETTINGS, tuesday("12:50"), [event()])).toEqual({ kind: "event", event: event() })
    // Without a place, all day, too far off or already started: no.
    for (const e of [event({ location: " " }), event({ allDay: true }), event({ minutes: 61 }), event({ minutes: 0 })]) {
      expect(alertReason(DEFAULT_ALERT_SETTINGS, tuesday("12:50"), [e])).toBeNull()
    }
    // Switched off: only the windows count.
    expect(alertReason({ ...DEFAULT_ALERT_SETTINGS, beforeEvents: false }, tuesday("12:50"), [event()])).toBeNull()
    // Inside a window the event still wins (the card says what it's for); the soonest one.
    const soon = event({ title: "Gym", minutes: 10 })
    expect(alertReason(DEFAULT_ALERT_SETTINGS, tuesday("08:00"), [event(), soon])).toEqual({ kind: "event", event: soon })
  })

  it("is never in quiet hours or on a muted day", () => {
    const always = { ...DEFAULT_ALERT_SETTINGS, weekdays: [{ from: "00:00", to: "23:59" }] }
    expect(alertReason(always, tuesday("22:00"))).toBeNull()
    expect(alertReason(always, tuesday("06:30"), [event({ minutes: 20 })])).toBeNull()
    expect(alertReason(always, tuesday("12:00"))?.kind).toBe("window")
    expect(alertReason({ ...always, mutedOn: "2026-12-22" }, tuesday("12:00"))).toBeNull()
    expect(alertReason({ ...always, mutedOn: "2026-12-21" }, tuesday("12:00"))?.kind).toBe("window")
    expect([isQuiet("21:59"), isQuiet("22:00"), isQuiet("03:00"), isQuiet("07:00")]).toEqual([false, true, true, false])
  })
})

describe("settings input", () => {
  it("sorts windows and refuses backwards or too many", () => {
    const parsed = alertSettingsInput.parse({
      enabled: true,
      air: false,
      weekdays: [
        { from: "16:00", to: "20:00" },
        { from: "07:00", to: "09:30" },
      ],
      weekend: [],
      beforeEvents: true,
    })
    expect(windowsLabel(parsed.weekdays)).toBe("07:00–09:30, 16:00–20:00")
    expect(windowsLabel(parsed.weekend)).toBe("none")
    const bad = (weekdays: unknown) => alertSettingsInput.safeParse({ ...parsed, weekdays }).success
    expect(bad([{ from: "10:00", to: "09:00" }])).toBe(false)
    expect(bad([{ from: "7:00", to: "09:00" }])).toBe(false)
    expect(bad(Array.from({ length: 4 }, () => ({ from: "10:00", to: "11:00" })))).toBe(false)
  })
})

describe("eventNote", () => {
  it("says what the alert is for", () => {
    expect(eventNote(event())).toBe("Before Dentist at 13:30 · Vinohradská 12")
    expect(eventNote(event({ title: "x".repeat(80) }))).toContain(`${"x".repeat(59)}…`)
  })
})
