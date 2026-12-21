import { describe, expect, it } from "vitest"
import { dueReminder, dueReminders, firstRemindOn, nextReminder, REMINDER_KEY, reminderKey, type ScheduledLoan } from "./reminders"

const ID = "0b9f6c1e-4a7d-4d1e-9b0a-2c3d4e5f6a7b"
const loan = (over: Partial<ScheduledLoan> = {}): ScheduledLoan => ({
  id: ID,
  status: "out",
  remindOn: "2026-12-22",
  remindersFrom: "2026-12-08",
  ...over,
})
const at = (today: string, time = "10:00") => ({ today, time })
const none = new Set<string>()

describe("firstRemindOn", () => {
  it("is the agreed day, or N days (14 by default) after it changed hands", () => {
    expect(firstRemindOn("2026-12-08", "2027-01-05")).toBe("2027-01-05")
    expect(firstRemindOn("2026-12-08", null)).toBe("2026-12-22")
    expect(firstRemindOn("2026-12-08", null, 30)).toBe("2027-01-07")
  })
})

describe("dueReminder", () => {
  it("is due at 10:00 on the reminder day, not before", () => {
    expect(dueReminder(loan(), at("2026-12-22", "09:59"), none)).toBeNull()
    expect(dueReminder(loan(), at("2026-12-21", "23:00"), none)).toBeNull()
    expect(dueReminder(loan(), at("2026-12-22"), none)).toEqual({ id: ID, key: `${ID}:2026-12-22`, late: false })
  })

  it("goes out once", () => {
    expect(dueReminder(loan(), at("2026-12-22"), new Set([reminderKey(ID, "2026-12-22")]))).toBeNull()
  })

  it("goes out late within a week if the bot was down, then never", () => {
    expect(dueReminder(loan(), at("2026-12-29", "08:00"), none)).toMatchObject({ late: true })
    expect(dueReminder(loan(), at("2026-12-30"), none)).toBeNull()
  })

  it("never for a closed loan or a reminder day set in the past", () => {
    expect(dueReminder(loan({ status: "returned" }), at("2026-12-22"), none)).toBeNull()
    expect(dueReminder(loan({ remindersFrom: "2026-12-23" }), at("2026-12-23"), none)).toBeNull()
  })

  it("makes keys the ack endpoint accepts", () => {
    expect(REMINDER_KEY.exec(reminderKey(ID, "2026-12-22"))?.[1]).toBe(ID)
    expect(REMINDER_KEY.test(`${ID}:2026-12-22:due`)).toBe(false)
  })
})

describe("dueReminders and nextReminder", () => {
  it("lists due cards, oldest reminder day first", () => {
    const other = "1b9f6c1e-4a7d-4d1e-9b0a-2c3d4e5f6a7b"
    const due = dueReminders([loan(), loan({ id: other, remindOn: "2026-12-20" }), loan({ id: "x", remindOn: "2027-01-01" })], at("2026-12-22"), none)
    expect(due.map((d) => d.id)).toEqual([other, ID])
  })

  it("tells the detail page when the next card comes", () => {
    expect(nextReminder(loan(), at("2026-12-21"))).toBe("2026-12-22")
    expect(nextReminder(loan(), at("2026-12-22", "10:30"))).toBeNull()
    expect(nextReminder(loan({ status: "written_off" }), at("2026-12-01"))).toBeNull()
  })
})
