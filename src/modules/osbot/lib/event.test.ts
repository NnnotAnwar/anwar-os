import { describe, expect, it } from "vitest"
import { parseQuickAdd } from "@/modules/calendar/lib/quick-add"
import { eventInput, eventWhen } from "./event"

// Saturday 19 Dec 2026.
const today = { year: 2026, month: 12, day: 19 }

describe("eventWhen", () => {
  it("shows the weekday, date and time range", () => {
    expect(eventWhen(parseQuickAdd("Dentist tue 14:00", today)!, today)).toBe("Tue 22 Dec · 14:00–15:00")
    expect(eventWhen(parseQuickAdd("Gym 14-15:30", today)!, today)).toBe("Sat 19 Dec · 14:00–15:30")
  })

  it("says all day without a time, and the year when it isn't this one", () => {
    expect(eventWhen(parseQuickAdd("Pay rent tomorrow", today)!, today)).toBe("Sun 20 Dec · all day")
    expect(eventWhen(parseQuickAdd("Flight 5.1. 6:00", today)!, today)).toBe("Tue 5 Jan 2027 · 06:00–07:00")
  })
})

describe("eventInput", () => {
  it("makes a timed event in the owner's zone", () => {
    expect(eventInput(parseQuickAdd("Dentist 22.12 14:00", today)!, "Bring the card", "Europe/Prague")).toEqual({
      title: "Dentist",
      notes: "Bring the card",
      allDay: false,
      startDate: "2026-12-22",
      endDate: "2026-12-22",
      startTime: "14:00",
      endTime: "15:00",
      timezone: "Europe/Prague",
    })
  })

  it("makes an all-day event without times", () => {
    expect(eventInput(parseQuickAdd("Holiday mon", today)!, "", "Europe/Prague")).toMatchObject({
      allDay: true,
      startDate: "2026-12-21",
      endDate: "2026-12-21",
      startTime: undefined,
      endTime: undefined,
    })
  })
})
