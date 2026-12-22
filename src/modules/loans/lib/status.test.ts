import { describe, expect, it } from "vitest"
import { byUrgency, loanState, type StatusInput } from "./status"

const loan = (over: Partial<StatusInput> = {}): StatusInput => ({
  direction: "lent",
  status: "out",
  expectedOn: null,
  remindOn: "2026-12-30",
  closedOn: null,
  ...over,
})
const today = "2026-12-22"

describe("loanState", () => {
  it("counts from the reminder day without an agreed return day", () => {
    expect(loanState(loan(), today)).toEqual({ tone: "later", label: "In 8 days", detail: "Reminder on 30 Dec", dueOn: "2026-12-30", daysLeft: 8 })
  })

  it("counts from the agreed day when there is one, even after ⏰ moved the reminder on", () => {
    const state = loanState(loan({ expectedOn: "2026-12-20", remindOn: "2026-12-27" }), today)
    expect(state).toMatchObject({ tone: "overdue", label: "2 days overdue", detail: "Back by 20 Dec", dueOn: "2026-12-20", daysLeft: -2 })
  })

  it("says today, tomorrow and soon", () => {
    expect(loanState(loan({ remindOn: today }), today)).toMatchObject({ tone: "today", label: "Due today" })
    expect(loanState(loan({ remindOn: "2026-12-23" }), today)).toMatchObject({ tone: "soon", label: "Tomorrow" })
    expect(loanState(loan({ remindOn: "2026-12-29" }), today)).toMatchObject({ tone: "soon", label: "In 7 days" })
    expect(loanState(loan({ remindOn: "2026-12-21" }), today)).toMatchObject({ tone: "overdue", label: "1 day overdue" })
  })

  it("puts the year on a day in another year", () => {
    expect(loanState(loan({ remindOn: "2027-02-01" }), today)).toMatchObject({ label: "In 41 days", detail: "Reminder on 1 Feb 2027" })
  })

  it("describes closed loans", () => {
    expect(loanState(loan({ status: "returned", closedOn: "2026-12-02" }), today)).toEqual({
      tone: "returned",
      label: "Returned",
      detail: "Returned 2 Dec",
      dueOn: null,
      daysLeft: null,
    })
    expect(loanState(loan({ direction: "borrowed", status: "returned", closedOn: "2026-12-02" }), today).label).toBe("Given back")
    expect(loanState(loan({ status: "written_off", closedOn: "2025-12-02" }), today).detail).toBe("Written off 2 Dec 2025")
  })
})

describe("byUrgency", () => {
  const row = (id: string, over: Partial<StatusInput>, startedOn = "2026-12-01") => {
    const input = loan(over)
    return { id, startedOn, closedOn: input.closedOn, state: loanState(input, today) }
  }

  it("puts the most overdue first, then soonest, closed ones last and newest first", () => {
    const rows = [
      row("later", { remindOn: "2027-01-10" }),
      row("closed-old", { status: "returned", closedOn: "2026-11-01" }),
      row("overdue", { remindOn: "2026-12-01" }),
      row("closed-new", { status: "returned", closedOn: "2026-12-10" }),
      row("soon", { remindOn: "2026-12-24" }),
    ]
    expect(rows.sort(byUrgency).map((r) => r.id)).toEqual(["overdue", "soon", "later", "closed-new", "closed-old"])
  })
})
