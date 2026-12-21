import { describe, expect, it } from "vitest"
import type { Forecast } from "@/modules/weather/lib/forecast"
import { departureReminder, REMINDER_KEY, reminderKey } from "./reminders"
import { tripForecast } from "./weather"

const ID = "11111111-1111-4111-8111-111111111111"
const trip = { id: ID, startsOn: "2027-05-01", status: "planned" as const }
const none = new Set<string>()

describe("the departure reminder", () => {
  it("is due from 18:00 on the eve", () => {
    expect(departureReminder(trip, { today: "2027-04-30", time: "17:59" }, none)).toBeNull()
    expect(departureReminder(trip, { today: "2027-04-30", time: "18:00" }, none)).toEqual({ key: `${ID}:2027-05-01`, late: false })
    expect(departureReminder(trip, { today: "2027-04-30", time: "23:30" }, none)?.late).toBe(false)
  })

  it("comes late on the day until noon, then never", () => {
    expect(departureReminder(trip, { today: "2027-05-01", time: "06:00" }, none)).toEqual({ key: `${ID}:2027-05-01`, late: true })
    expect(departureReminder(trip, { today: "2027-05-01", time: "12:00" }, none)).toBeNull()
    expect(departureReminder(trip, { today: "2027-04-29", time: "20:00" }, none)).toBeNull()
  })

  it("goes once, and not for a trip marked done", () => {
    expect(departureReminder(trip, { today: "2027-04-30", time: "19:00" }, new Set([reminderKey(trip)]))).toBeNull()
    expect(departureReminder({ ...trip, status: "done" }, { today: "2027-04-30", time: "19:00" }, none)).toBeNull()
    // Moved to other dates: a new key, a new card.
    expect(reminderKey({ ...trip, startsOn: "2027-06-01" })).not.toBe(reminderKey(trip))
    expect(REMINDER_KEY.test(reminderKey(trip))).toBe(true)
    expect(REMINDER_KEY.test(`${ID}:2027-05-01:x`)).toBe(false)
  })
})

const forecast: Forecast = {
  fetchedAt: "2027-04-29T06:00:00.000Z",
  days: ["2027-04-29", "2027-04-30", "2027-05-01", "2027-05-02", "2027-05-03", "2027-05-04"].map((date, i) => ({
    date,
    high: 20 + i,
    low: 10 + i,
    code: i % 2 ? 61 : 0,
    chance: i * 10,
  })),
} as unknown as Forecast

describe("the trip's forecast", () => {
  it("cuts the forecast to the trip's days", () => {
    const result = tripForecast(forecast, "2027-05-01", "2027-05-08", "2027-04-29")
    expect(result.state).toBe("forecast")
    if (result.state !== "forecast") return
    expect(result.days.map((d) => d.date)).toEqual(["2027-05-01", "2027-05-02", "2027-05-03", "2027-05-04"])
    expect(result.days[0]).toMatchObject({ high: 22, low: 12, chance: 20 })
    expect(result.days[0]!.condition.label).toBeTruthy()
  })

  it("starts from today during the trip", () => {
    const result = tripForecast(forecast, "2027-04-20", "2027-04-30", "2027-04-29")
    expect(result.state === "forecast" && result.days.map((d) => d.date)).toEqual(["2027-04-29", "2027-04-30"])
  })

  it("says when a far trip comes into view, that a past one is over, and when the forecast failed", () => {
    expect(tripForecast(null, "2027-08-01", "2027-08-08", "2027-04-29")).toEqual({ state: "later", from: "2027-07-27" })
    expect(tripForecast(forecast, "2027-01-01", "2027-01-08", "2027-04-29")).toEqual({ state: "past" })
    expect(tripForecast(null, "2027-05-01", "2027-05-08", "2027-04-29")).toEqual({ state: "unavailable" })
  })
})
