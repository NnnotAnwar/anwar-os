import { describe, expect, it } from "vitest"
import { groupOf, itemStatus } from "./status"
import { templates } from "./templates"
import { timeline } from "./timeline"
import { isIsoDay } from "./dates"
import { nextYearlyFrom } from "./schedule"

const TODAY = "2026-12-21"
const s = (dueOn: string, snoozedUntil: string | null = null, completedOn: string | null = null) => itemStatus({ dueOn, snoozedUntil, completedOn }, TODAY)

describe("status", () => {
  it("reads overdue, today, soon and later", () => {
    expect(s("2026-12-18")).toMatchObject({ tone: "overdue", label: "Overdue", detail: "Overdue by 3 days · 18 Dec 2026", daysLeft: -3 })
    expect(s("2026-12-21")).toMatchObject({ tone: "today", label: "Due today" })
    expect(s("2026-12-22")).toMatchObject({ tone: "soon", label: "Tomorrow", detail: "Due tomorrow · 22 Dec 2026" })
    expect(s("2027-01-20")).toMatchObject({ tone: "soon", label: "In 30 days" })
    expect(s("2027-01-21")).toMatchObject({ tone: "later", label: "In 31 days" })
  })

  it("parks a snoozed item until the snooze date", () => {
    const snoozed = s("2026-12-18", "2026-12-28")
    expect(snoozed).toMatchObject({ tone: "soon", label: "Snoozed", effectiveOn: "2026-12-28", snoozedUntil: "2026-12-28" })
    expect(snoozed.detail).toBe("Snoozed until 28 Dec 2026 · was due 18 Dec 2026")
    // A snooze that ended counts no more.
    expect(s("2026-12-18", "2026-12-20")).toMatchObject({ tone: "overdue", snoozedUntil: null })
    // Snoozed to before the due date: the due date still counts.
    expect(s("2027-02-01", "2026-12-28")).toMatchObject({ tone: "later", effectiveOn: "2027-02-01", label: "Snoozed" })
  })

  it("groups into the views", () => {
    expect(groupOf(s("2026-12-01"))).toBe("overdue")
    expect(groupOf(s("2026-12-21"))).toBe("soon")
    expect(groupOf(s("2027-03-01"))).toBe("later")
    expect(groupOf(s("2026-12-01", null, "2026-12-10"))).toBe("done")
  })
})

describe("timeline", () => {
  it("covers 12 months, projects recurring items and keeps overdue ones in this month", () => {
    const months = timeline(
      [
        { id: "a", title: "Filter", category: "home", schedule: { kind: "interval", every: 3, unit: "month" }, effectiveOn: "2027-01-15", dueOn: "2027-01-15", completedOn: null },
        { id: "b", title: "Tax return", category: "money", schedule: { kind: "yearly", month: 5, day: 1 }, effectiveOn: "2027-05-01", dueOn: "2027-05-01", completedOn: null },
        { id: "c", title: "Boiler", category: "home", schedule: { kind: "interval", every: 1, unit: "year" }, effectiveOn: "2026-11-02", dueOn: "2026-11-02", completedOn: null },
        { id: "d", title: "Old one-off", category: "other", schedule: { kind: "once" }, effectiveOn: "2026-10-01", dueOn: "2026-10-01", completedOn: "2026-10-01" },
      ],
      TODAY,
    )
    expect(months).toHaveLength(12)
    expect(months[0]!.month).toBe("2026-12")
    expect(months[11]!.month).toBe("2027-11")
    expect(months[0]!.entries).toEqual([{ id: "c", title: "Boiler", category: "home", day: "2026-11-02", overdue: true, projected: false }])
    const filter = months.flatMap((m) => m.entries.filter((e) => e.id === "a").map((e) => e.day))
    expect(filter).toEqual(["2027-01-15", "2027-04-15", "2027-07-15", "2027-10-15"])
    expect(months.flatMap((m) => m.entries.filter((e) => e.id === "b").map((e) => e.day))).toEqual(["2027-05-01"])
    // The overdue boiler is projected a year from today, after the window: nothing more.
    expect(months.flatMap((m) => m.entries.filter((e) => e.id === "c"))).toHaveLength(1)
    expect(months.flatMap((m) => m.entries.filter((e) => e.id === "d"))).toHaveLength(0)
  })
})

describe("templates", () => {
  it("have unique ids, valid schedules and a hint where the owner sets the date", () => {
    expect(new Set(templates.map((t) => t.id)).size).toBe(templates.length)
    for (const t of templates) {
      expect(t.title.length).toBeLessThanOrEqual(80)
      expect(t.notes.length).toBeLessThanOrEqual(2000)
      expect(t.remindDays).toBeGreaterThanOrEqual(0)
      if (t.date !== "fixed") expect(t.dateHint).not.toBe("")
      if (t.date === "fixed") expect(t.schedule.kind).toBe("yearly")
    }
  })

  it("puts the tax return on the next 1 May", () => {
    const tax = templates.find((t) => t.id === "cz-tax-return")!
    expect(tax.schedule).toEqual({ kind: "yearly", month: 5, day: 1 })
    const due = nextYearlyFrom(TODAY, 5, 1)
    expect(isIsoDay(due) && due).toBe("2027-05-01")
  })
})
