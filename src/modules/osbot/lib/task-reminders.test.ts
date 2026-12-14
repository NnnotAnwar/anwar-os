import { describe, expect, it } from "vitest"
import { dueTaskReminders, reminderDays, TASK_REMINDER_KEY, taskReminderKey, type ReminderTask } from "./task-reminders"

const TZ = "Europe/Prague"
const ID = "d19b5f53-183f-4732-b5a7-7ac42c2ea863"
const ID2 = "4bf64044-63be-427e-a589-13991d2677c7"

// 13 Dec 2026, 20:00 in Prague = 19:00 UTC (CET, +1).
const task = (over: Partial<ReminderTask> = {}): ReminderTask => ({
  id: ID,
  title: "Order the menus",
  dueDate: "2026-12-13",
  dueTime: "20:00:00",
  updatedAt: new Date("2026-12-12T21:58:26Z"),
  ...over,
})
const at = (iso: string) => new Date(iso)
const none = new Set<string>()

describe("dueTaskReminders", () => {
  it("is not due before its time, and is due from the minute it comes", () => {
    expect(dueTaskReminders([task()], at("2026-12-13T18:59:59Z"), TZ, none)).toEqual([])
    const [r] = dueTaskReminders([task()], at("2026-12-13T19:00:02Z"), TZ, none)
    expect(r).toMatchObject({
      key: `${ID}:2026-12-13T20:00`,
      id: ID,
      title: "Order the menus",
      time: "20:00",
      at: "2026-12-13T19:00:00.000Z",
      late: false,
      when: "20:00",
    })
  })

  it("reads the time in the owner's zone, summer time included", () => {
    // 1 Jul, 09:30 in Prague = 07:30 UTC (CEST, +2).
    const summer = task({ dueDate: "2026-07-01", dueTime: "09:30", updatedAt: at("2026-06-30T10:00:00Z") })
    expect(dueTaskReminders([summer], at("2026-07-01T07:29:00Z"), TZ, none)).toEqual([])
    expect(dueTaskReminders([summer], at("2026-07-01T07:30:01Z"), TZ, none)).toHaveLength(1)
  })

  it("is sent once: a delivered key is skipped", () => {
    const key = taskReminderKey(ID, "2026-12-13", "20:00")
    expect(dueTaskReminders([task()], at("2026-12-13T19:01:00Z"), TZ, new Set([key]))).toEqual([])
  })

  it("comes late after an outage, marked late, but not after the lookback", () => {
    const [late] = dueTaskReminders([task()], at("2026-12-13T19:30:00Z"), TZ, none)
    expect(late.late).toBe(true)
    expect(dueTaskReminders([task()], at("2026-12-14T01:00:00Z"), TZ, none)).toHaveLength(1)
    expect(dueTaskReminders([task()], at("2026-12-14T01:00:01Z"), TZ, none)).toEqual([])
  })

  it("names the day when it isn't the owner's today", () => {
    // 00:30 on the 14th in Prague; the task was due 23:50 on the 13th.
    const lastNight = task({ dueTime: "23:50" })
    const [r] = dueTaskReminders([lastNight], at("2026-12-13T23:30:00Z"), TZ, none)
    expect(r.when).toBe("Sun 13 Dec · 23:50")
  })

  it("says nothing for a time set after it had passed", () => {
    const setLate = task({ updatedAt: at("2026-12-13T19:05:00Z") })
    expect(dueTaskReminders([setLate], at("2026-12-13T19:06:00Z"), TZ, none)).toEqual([])
  })

  it("arms again when the task moves to another time", () => {
    const sent = new Set([taskReminderKey(ID, "2026-12-13", "20:00")])
    const moved = task({ dueTime: "21:00", updatedAt: at("2026-12-13T19:10:00Z") })
    expect(dueTaskReminders([moved], at("2026-12-13T20:00:30Z"), TZ, sent)).toHaveLength(1)
  })

  it("orders by time and skips malformed rows", () => {
    const due = dueTaskReminders(
      [task({ id: ID2, dueTime: "20:05" }), task(), task({ id: ID2, dueTime: "nope" })],
      at("2026-12-13T19:06:00Z"),
      TZ,
      none,
    )
    expect(due.map((r) => r.time)).toEqual(["20:00", "20:05"])
  })
})

describe("keys and days", () => {
  it("keys match the ack pattern", () => {
    expect(TASK_REMINDER_KEY.test(taskReminderKey(ID, "2026-12-13", "20:00"))).toBe(true)
    expect(TASK_REMINDER_KEY.test(`${ID}:2026-12-13`)).toBe(false)
  })

  it("looks at yesterday and today in the owner's zone", () => {
    expect(reminderDays(at("2026-12-13T23:30:00Z"), TZ)).toEqual({ from: "2026-12-13", to: "2026-12-14" })
  })
})
