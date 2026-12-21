import { describe, expect, it } from "vitest"
import { addMonthsIso, daysOf, formatDay, formatLongDay, formatRange, lengthLabel } from "./dates"
import { countdown, effectiveStatus, sortTrips, statusFromDates } from "./status"

describe("dates", () => {
  it("adds calendar months, clamping to the month's last day", () => {
    expect(addMonthsIso("2027-05-08", 6)).toBe("2027-11-08")
    expect(addMonthsIso("2027-08-31", 6)).toBe("2028-02-29")
    expect(addMonthsIso("2026-08-31", 6)).toBe("2027-02-28")
    expect(addMonthsIso("2027-11-15", 3)).toBe("2028-02-15")
    expect(addMonthsIso("2027-05-08", 0)).toBe("2027-05-08")
  })

  it("lists every day of a trip, both ends included", () => {
    expect(daysOf("2027-04-29", "2027-05-02")).toEqual(["2027-04-29", "2027-04-30", "2027-05-01", "2027-05-02"])
    expect(daysOf("2027-05-01", "2027-05-01")).toEqual(["2027-05-01"])
    expect(daysOf("2027-05-02", "2027-05-01")).toEqual([])
  })

  it("formats days and ranges", () => {
    expect(formatDay("2027-05-01")).toBe("Sat 1 May")
    expect(formatLongDay("2027-05-01")).toBe("Saturday 1 May")
    expect(formatRange("2027-05-01", "2027-05-08")).toBe("1–8 May 2027")
    expect(formatRange("2027-04-28", "2027-05-03")).toBe("28 Apr – 3 May 2027")
    expect(formatRange("2026-12-28", "2027-01-03")).toBe("28 Dec 2026 – 3 Jan 2027")
    expect(formatRange("2027-05-01", "2027-05-01")).toBe("1 May 2027")
    expect(lengthLabel("2027-05-01", "2027-05-08")).toBe("8 days")
    expect(lengthLabel("2027-05-01", "2027-05-01")).toBe("1 day")
  })
})

describe("status", () => {
  it("follows the dates unless set by hand", () => {
    expect(statusFromDates("2027-05-01", "2027-05-08", "2027-04-30")).toBe("planned")
    expect(statusFromDates("2027-05-01", "2027-05-08", "2027-05-01")).toBe("ongoing")
    expect(statusFromDates("2027-05-01", "2027-05-08", "2027-05-08")).toBe("ongoing")
    expect(statusFromDates("2027-05-01", "2027-05-08", "2027-05-09")).toBe("done")
    expect(effectiveStatus({ status: null, startsOn: "2027-05-01", endsOn: "2027-05-08" }, "2027-05-03")).toBe("ongoing")
    expect(effectiveStatus({ status: "done", startsOn: "2027-05-01", endsOn: "2027-05-08" }, "2027-05-03")).toBe("done")
  })

  it("counts down, then counts the days, then how long ago", () => {
    expect(countdown("2027-05-01", "2027-05-08", "2027-04-19")).toBe("in 12 days")
    expect(countdown("2027-05-01", "2027-05-08", "2027-04-30")).toBe("tomorrow")
    expect(countdown("2027-05-01", "2027-05-08", "2027-05-01")).toBe("Day 1 of 8")
    expect(countdown("2027-05-01", "2027-05-08", "2027-05-03")).toBe("Day 3 of 8")
    expect(countdown("2027-05-01", "2027-05-08", "2027-05-09")).toBe("ended yesterday")
    expect(countdown("2027-05-01", "2027-05-08", "2027-05-18")).toBe("ended 10 days ago")
  })

  it("sorts ongoing first, then the soonest planned, then the latest done", () => {
    const trip = (name: string, status: "planned" | "ongoing" | "done", startsOn: string, endsOn: string) => ({ name, status, startsOn, endsOn })
    const sorted = sortTrips([
      trip("Old", "done", "2026-01-01", "2026-01-05"),
      trip("Later", "planned", "2027-09-01", "2027-09-05"),
      trip("Recent", "done", "2026-10-01", "2026-10-05"),
      trip("Now", "ongoing", "2026-12-20", "2026-12-28"),
      trip("Soon", "planned", "2027-01-10", "2027-01-12"),
    ])
    expect(sorted.map((t) => t.name)).toEqual(["Now", "Soon", "Later", "Recent", "Old"])
  })
})
