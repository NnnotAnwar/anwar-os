import { describe, expect, it } from "vitest"
import { cadenceLabel, contactStatus, dueLabel, isOverdue, lastTalkedLabel } from "./cadence"

const today = "2026-12-21"

describe("contact cadence", () => {
  it("is never due without a cadence", () => {
    const status = contactStatus({ lastTalkedOn: "2026-01-01", contactEveryDays: null, addedOn: "2025-01-01" }, today)
    expect(status).toEqual({ dueOn: null, overdueDays: null, daysSince: 354 })
    expect(isOverdue(status)).toBe(false)
    expect(dueLabel(status, today)).toBeNull()
  })

  it("counts from the last conversation", () => {
    const due = contactStatus({ lastTalkedOn: "2026-12-07", contactEveryDays: 14, addedOn: "2025-01-01" }, today)
    expect(due).toEqual({ dueOn: "2026-12-21", overdueDays: 0, daysSince: 14 })
    expect(dueLabel(due, today)).toBe("Due today")

    const late = contactStatus({ lastTalkedOn: "2026-11-01", contactEveryDays: 30, addedOn: "2025-01-01" }, today)
    expect(late.overdueDays).toBe(20)
    expect(dueLabel(late, today)).toBe("20 days overdue")

    const fine = contactStatus({ lastTalkedOn: "2026-12-20", contactEveryDays: 7, addedOn: "2025-01-01" }, today)
    expect(isOverdue(fine)).toBe(false)
    expect(dueLabel(fine, today)).toBe("Due in 6 days")
  })

  it("counts from the day they were added when nothing is logged", () => {
    expect(isOverdue(contactStatus({ lastTalkedOn: null, contactEveryDays: 30, addedOn: "2026-12-01" }, today))).toBe(false)
    expect(contactStatus({ lastTalkedOn: null, contactEveryDays: 7, addedOn: "2026-12-01" }, today)).toEqual({
      dueOn: "2026-12-08",
      overdueDays: 13,
      daysSince: null,
    })
  })

  it("names the cadence and the last talk", () => {
    expect(cadenceLabel(14)).toBe("every 2 weeks")
    expect(cadenceLabel(91)).toBe("every 3 months")
    expect(cadenceLabel(21)).toBe("every 3 weeks")
    expect(cadenceLabel(45)).toBe("every 45 days")
    expect(cadenceLabel(1)).toBe("every day")
    expect(lastTalkedLabel(null)).toBe("No conversation logged yet")
    expect(lastTalkedLabel(0)).toBe("Talked today")
    expect(lastTalkedLabel(1)).toBe("Talked yesterday")
    expect(lastTalkedLabel(40)).toBe("Talked 40 days ago")
  })
})
