import { describe, expect, it } from "vitest"
import { parseDuration, parseIcs, unfold, unescapeText } from "./ics-parse"

const TZ = "Europe/Prague"
const cal = (...lines: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", ...lines, "END:VCALENDAR"].join("\r\n")

describe("parseIcs", () => {
  it("reads a Shiftella feed: UTC shifts and all-day time off", () => {
    const text = cal(
      "X-WR-CALNAME:Shiftella · Směny",
      "BEGIN:VEVENT",
      "UID:shift-1@shiftella.app",
      "DTSTAMP:20261201T080000Z",
      "DTSTART:20261211T100000Z",
      "DTEND:20261211T220000Z",
      "SUMMARY:Směna · San Carlo",
      "LOCATION:San Carlo",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:timeoff-1@shiftella.app",
      "DTSTART;VALUE=DATE:20261224",
      "DTEND;VALUE=DATE:20261227",
      "SUMMARY:Dovolená",
      "END:VEVENT",
    )
    const { name, events } = parseIcs(text, TZ)
    expect(name).toBe("Shiftella · Směny")
    expect(events[0]).toMatchObject({
      uid: "shift-1@shiftella.app",
      title: "Směna · San Carlo",
      location: "San Carlo",
      allDay: false,
      start: new Date("2026-12-11T10:00:00Z"),
      end: new Date("2026-12-11T22:00:00Z"),
      rrule: null,
    })
    expect(events[1]).toMatchObject({ allDay: true, start: new Date("2026-12-24T00:00:00Z"), end: new Date("2026-12-27T00:00:00Z") })
  })

  it("reads TZID wall-clock times, folded lines, escapes and a weekly rule", () => {
    const text = cal(
      "BEGIN:VEVENT",
      "UID:lecture-42",
      "DTSTART;TZID=Europe/Prague:20260302T091500",
      "DTEND;TZID=Europe/Prague:20260302T104500",
      "RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=13",
      "SUMMARY:Ekonometrie\\, přednáška",
      "DESCRIPTION:Room B\\nbring a calculator and the long",
      "  version of the notes",
      "BEGIN:VALARM",
      "TRIGGER:-PT15M",
      "DESCRIPTION:Reminder",
      "END:VALARM",
      "END:VEVENT",
    )
    const [e] = parseIcs(text, TZ).events
    expect(e).toMatchObject({ title: "Ekonometrie, přednáška", timezone: "Europe/Prague", rrule: "FREQ=WEEKLY;BYDAY=MO;COUNT=13" })
    expect(e!.notes).toBe("Room B\nbring a calculator and the long version of the notes")
    // 09:15 in Prague in March (CET) is 08:15 UTC.
    expect(e!.start.toISOString()).toBe("2026-03-02T08:15:00.000Z")
  })

  it("takes DURATION, floating times in the owner's zone, and gives all-day events their day", () => {
    const text = cal(
      "BEGIN:VEVENT",
      "UID:a",
      "DTSTART:20260710T180000",
      "DURATION:PT1H30M",
      "SUMMARY:Football",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:b",
      "DTSTART;VALUE=DATE:20260801",
      "END:VEVENT",
    )
    const [a, b] = parseIcs(text, TZ).events
    expect(a!.start.toISOString()).toBe("2026-07-10T16:00:00.000Z") // CEST
    expect(a!.end.toISOString()).toBe("2026-07-10T17:30:00.000Z")
    expect(b).toMatchObject({ title: "Busy", allDay: true, end: new Date("2026-08-02T00:00:00Z") })
  })

  it("skips cancelled events, moved instances, broken ones; unknown rules import the first instance", () => {
    const text = cal(
      "BEGIN:VEVENT",
      "UID:c",
      "STATUS:CANCELLED",
      "DTSTART:20260101T100000Z",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:d",
      "RECURRENCE-ID:20260105T100000Z",
      "DTSTART:20260106T100000Z",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:e",
      "DTSTART:garbage",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:f",
      "DTSTART:20260101T100000Z",
      "RRULE:FREQ=HOURLY;INTERVAL=2",
      "END:VEVENT",
    )
    const { events, skipped } = parseIcs(text, TZ)
    expect(events.map((e) => [e.uid, e.rrule])).toEqual([["f", null]])
    expect(skipped).toBe(3)
  })

  it("stops at the limit", () => {
    const many = Array.from({ length: 5 }, (_, i) => `BEGIN:VEVENT\r\nUID:${i}\r\nDTSTART:2026010${i + 1}T100000Z\r\nEND:VEVENT`)
    expect(parseIcs(cal(...many), TZ, 3).events).toHaveLength(3)
  })
})

describe("helpers", () => {
  it("unfolds, unescapes and reads durations", () => {
    expect(unfold("A:1\r\n 2\r\n\t3\r\nB:x")).toEqual(["A:123", "B:x"])
    expect(unescapeText("a\\,b\;c\\\\d\\Ne")).toBe("a,b;c\\d\ne")
    expect(parseDuration("P1DT2H")).toBe(26 * 3600_000)
    expect(parseDuration("-PT15M")).toBe(-15 * 60_000)
    expect(parseDuration("nope")).toBeNull()
  })
})
