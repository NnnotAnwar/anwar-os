import { describe, expect, it } from "vitest"
import { firstItem, itemsOn, planByDay, timeLabel, type PlanItem } from "./itinerary"

let n = 0
const item = (fields: Partial<PlanItem> & Pick<PlanItem, "title" | "day">): PlanItem => ({
  id: `i${++n}`,
  kind: "activity",
  startTime: null,
  endsOn: null,
  endTime: null,
  address: "",
  bookingRef: "",
  url: "",
  notes: "",
  createdAt: `2026-12-01T00:00:${String(n).padStart(2, "0")}Z`,
  ...fields,
})

const flight = item({ title: "Flight", kind: "transport", day: "2027-05-01", startTime: "07:15", endTime: "10:00" })
const hotel = item({ title: "Hotel", kind: "stay", day: "2027-05-01", startTime: "15:00", endsOn: "2027-05-04", endTime: "11:00" })
const dinner = item({ title: "Dinner", day: "2027-05-01" })
const tram = item({ title: "Tram 28", day: "2027-05-02", startTime: "09:00" })
const early = item({ title: "Before the dates", day: "2027-04-28" })

describe("the plan", () => {
  it("groups by day, in time order, untimed after the timed", () => {
    const plan = planByDay([dinner, tram, hotel, flight, early], "2027-05-01", "2027-05-04")
    expect(plan.days.map((d) => [d.number, d.day, d.items.map((i) => i.title)])).toEqual([
      [1, "2027-05-01", ["Flight", "Hotel", "Dinner"]],
      [2, "2027-05-02", ["Tram 28"]],
      [3, "2027-05-03", []],
      [4, "2027-05-04", []],
    ])
    expect(plan.days.map((d) => d.continuing.map((i) => i.title))).toEqual([[], ["Hotel"], ["Hotel"], ["Hotel"]])
    expect(plan.outside.map((i) => i.title)).toEqual(["Before the dates"])
  })

  it("finds the first item, and what's on a day including check-outs", () => {
    expect(firstItem([dinner, hotel, flight])?.title).toBe("Flight")
    expect(firstItem([])).toBeNull()
    expect(itemsOn([dinner, tram, hotel, flight], "2027-05-01").map((x) => x.item.title)).toEqual(["Flight", "Hotel", "Dinner"])
    const lastDay = itemsOn([hotel, item({ title: "Museum", day: "2027-05-04", startTime: "13:00" })], "2027-05-04")
    expect(lastDay.map((x) => [x.item.title, x.ending])).toEqual([
      ["Hotel", true],
      ["Museum", false],
    ])
  })

  it("labels times", () => {
    expect(timeLabel(flight)).toBe("07:15–10:00")
    expect(timeLabel(hotel)).toBe("15:00")
    expect(timeLabel(dinner)).toBe("")
    expect(timeLabel(item({ title: "x", day: "2027-05-01", endTime: "12:00" }))).toBe("until 12:00")
  })
})
