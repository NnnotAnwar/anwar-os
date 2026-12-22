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

  it("writes a series with EXDATEs and changed instances out as single events around now", () => {
    const text = cal(
      "BEGIN:VEVENT",
      "UID:standup",
      "DTSTART;TZID=Europe/Prague:20261221T090000",
      "DTEND;TZID=Europe/Prague:20261221T091500",
      "RRULE:FREQ=DAILY;COUNT=6",
      "EXDATE;TZID=Europe/Prague:20261222T090000,20261223T090000",
      "SUMMARY:Stand-up",
      "END:VEVENT",
      // Thursday moved to 10:00 and renamed…
      "BEGIN:VEVENT",
      "UID:standup",
      "RECURRENCE-ID;TZID=Europe/Prague:20261224T090000",
      "DTSTART;TZID=Europe/Prague:20261224T100000",
      "DTEND;TZID=Europe/Prague:20261224T101500",
      "SUMMARY:Stand-up (late)",
      "END:VEVENT",
      // …and Friday cancelled (given in UTC: the same instant).
      "BEGIN:VEVENT",
      "UID:standup",
      "RECURRENCE-ID:20261225T080000Z",
      "DTSTART:20261225T080000Z",
      "STATUS:CANCELLED",
      "END:VEVENT",
    )
    const { events, windowed } = parseIcs(text, TZ, 5000, new Date("2026-12-22T12:00:00Z"))
    expect(windowed).toBe(1)
    expect(events.map((e) => [e.start.toISOString(), e.title, e.rrule])).toEqual([
      ["2026-12-21T08:00:00.000Z", "Stand-up", null],
      ["2026-12-24T09:00:00.000Z", "Stand-up (late)", null],
      ["2026-12-26T08:00:00.000Z", "Stand-up", null],
    ])
    // Stable per instance, so the next sync updates instead of duplicating.
    expect(events.map((e) => e.uid)).toEqual([
      "standup/2026-12-21T08:00:00.000Z",
      "standup/2026-12-24T08:00:00.000Z",
      "standup/2026-12-26T08:00:00.000Z",
    ])
  })

  it("leaves out an all-day EXDATE and keeps a plain series as one recurring event", () => {
    const text = cal(
      "BEGIN:VEVENT",
      "UID:gym",
      "DTSTART;VALUE=DATE:20261228",
      "RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=3",
      "EXDATE;VALUE=DATE:20270104",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:plain",
      "DTSTART:20261228T100000Z",
      "RRULE:FREQ=WEEKLY",
      "END:VEVENT",
    )
    const { events, windowed } = parseIcs(text, TZ, 5000, new Date("2026-12-22T12:00:00Z"))
    expect(windowed).toBe(1)
    expect(events.map((e) => [e.uid, e.start.toISOString().slice(0, 10), e.rrule])).toEqual([
      ["gym/2026-12-28T00:00:00.000Z", "2026-12-28", null],
      ["gym/2027-01-11T00:00:00.000Z", "2027-01-11", null],
      ["plain", "2026-12-28", "FREQ=WEEKLY"],
    ])
  })

  it("reads Outlook's Windows zone names and other non-IANA TZIDs through their VTIMEZONE", () => {
    const vtimezone = (tzid: string, std: string, dst: string | null, extra: string[] = []) => [
      "BEGIN:VTIMEZONE",
      `TZID:${tzid}`,
      ...extra,
      "BEGIN:STANDARD",
      "DTSTART:16010101T030000",
      `TZOFFSETFROM:${dst ?? std}`,
      `TZOFFSETTO:${std}`,
      "END:STANDARD",
      ...(dst ? ["BEGIN:DAYLIGHT", "DTSTART:16010101T020000", `TZOFFSETFROM:${std}`, `TZOFFSETTO:${dst}`, "END:DAYLIGHT"] : []),
      "END:VTIMEZONE",
    ]
    const at = (uid: string, tzid: string) => ["BEGIN:VEVENT", `UID:${uid}`, `DTSTART;TZID="${tzid}":20260115T090000`, "END:VEVENT"]
    const text = cal(
      ...vtimezone("Eastern Standard Time", "-0500", "-0400"),
      ...vtimezone("Custom Kazakh", "+0500", null),
      ...vtimezone("Lightning zone", "-0800", "-0700", ["X-LIC-LOCATION:America/Los_Angeles"]),
      ...at("ny", "Eastern Standard Time"),
      ...at("almaty", "Custom Kazakh"),
      ...at("la", "Lightning zone"),
      ...at("moz", "/mozilla.org/20050126_1/Asia/Tokyo"),
      ...at("unknown", "Nowhere Standard Time"),
    )
    const byUid = Object.fromEntries(parseIcs(text, TZ).events.map((e) => [e.uid, [e.start.toISOString(), e.timezone]]))
    expect(byUid).toEqual({
      ny: ["2026-01-15T14:00:00.000Z", "America/New_York"],
      almaty: ["2026-01-15T04:00:00.000Z", expect.any(String)],
      la: ["2026-01-15T17:00:00.000Z", "America/Los_Angeles"],
      moz: ["2026-01-15T00:00:00.000Z", "Asia/Tokyo"],
      // Nothing to go on: the owner's zone, as before.
      unknown: ["2026-01-15T08:00:00.000Z", TZ],
    })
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
