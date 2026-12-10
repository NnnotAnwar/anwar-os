import { describe, expect, it } from "vitest"
import type { Occurrence } from "../schema"
import { shiftOn } from "./work-days"

const occ = (over: Partial<Occurrence>): Occurrence => ({
  key: "k",
  eventId: "e",
  title: "Смена — San Carlo",
  location: "San Carlo",
  category: "work",
  start: "2026-12-11T10:00:00.000Z",
  end: "2026-12-11T22:00:00.000Z",
  allDay: false,
  timezone: "Europe/Prague",
  recurring: true,
  subscriptionId: null,
  ...over,
})

describe("shiftOn", () => {
  it("finds the day's Work event, in the owner's clock", () => {
    expect(shiftOn([occ({})], "2026-12-11", "Europe/Prague")).toEqual({ title: "Смена — San Carlo", location: "San Carlo", from: "11:00", to: "23:00" })
  })

  it("ignores other categories and a shift that started the day before", () => {
    expect(shiftOn([occ({ category: "personal" })], "2026-12-11", "Europe/Prague")).toBeNull()
    expect(shiftOn([occ({ start: "2026-12-10T21:00:00.000Z", end: "2026-12-11T03:00:00.000Z" })], "2026-12-11", "Europe/Prague")).toBeNull()
  })

  it("needs a shift with hours (an all-day Work event is time off or a note), and picks the earliest of two", () => {
    expect(shiftOn([occ({ allDay: true, start: "2026-12-11T00:00:00.000Z", end: "2026-12-12T00:00:00.000Z" })], "2026-12-11", "Europe/Prague")).toBeNull()
    const early = occ({ title: "Morning", start: "2026-12-11T06:00:00.000Z" })
    expect(shiftOn([occ({}), early], "2026-12-11", "Europe/Prague")?.title).toBe("Morning")
  })
})
