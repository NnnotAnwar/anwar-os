import { describe, expect, it } from "vitest"
import { ownerClock } from "./dates"
import { candidateKeys, currentStage, dueReminder, dueReminders, nextReminder, REMINDER_KEY, reminderStages, type ScheduledItem } from "./reminders"

const ID = "0b9f6c1e-4a7d-4d1e-9b0a-2c3d4e5f6a7b"
const item = (over: Partial<ScheduledItem> = {}): ScheduledItem => ({
  id: ID,
  dueOn: "2027-01-31",
  remindDays: 30,
  remindersFrom: "2026-11-01",
  snoozedUntil: null,
  completedOn: null,
  ...over,
})
const at = (today: string, time = "10:00") => ({ today, time })
const none = new Set<string>()

describe("stages", () => {
  it("has the window day and the due day", () => {
    expect(reminderStages(item())).toEqual([
      { stage: "window", day: "2027-01-01" },
      { stage: "due", day: "2027-01-31" },
    ])
  })

  it("has only the due day without a window, and nothing once finished", () => {
    expect(reminderStages(item({ remindDays: 0 }))).toEqual([{ stage: "due", day: "2027-01-31" }])
    expect(reminderStages(item({ completedOn: "2027-01-02" }))).toEqual([])
  })

  it("replaces the stages up to a snooze with one card on its day", () => {
    expect(reminderStages(item({ snoozedUntil: "2027-01-08" }))).toEqual([
      { stage: "snooze-2027-01-08", day: "2027-01-08" },
      { stage: "due", day: "2027-01-31" },
    ])
    expect(reminderStages(item({ snoozedUntil: "2027-02-07" }))).toEqual([{ stage: "snooze-2027-02-07", day: "2027-02-07" }])
  })

  it("makes keys the ack endpoint accepts", () => {
    for (const key of candidateKeys(item({ snoozedUntil: "2027-01-08" }))) expect(REMINDER_KEY.test(key)).toBe(true)
    expect(REMINDER_KEY.exec(`${ID}:2027-01-31:due`)?.[1]).toBe(ID)
    expect(REMINDER_KEY.test(`${ID}:2027-01-31:expired`)).toBe(false)
  })
})

describe("what goes out", () => {
  it("waits for 10:00 on the window day", () => {
    expect(dueReminder(item(), at("2027-01-01", "09:59"), none)).toBeNull()
    expect(dueReminder(item(), at("2027-01-01"), none)).toEqual({
      id: ID,
      stage: "window",
      sendOn: "2027-01-01",
      late: false,
      key: `${ID}:2027-01-31:window`,
    })
  })

  it("sends each stage once", () => {
    expect(dueReminder(item(), at("2027-01-05"), new Set([`${ID}:2027-01-31:window`]))).toBeNull()
    expect(dueReminder(item(), at("2027-01-31", "10:05"), new Set([`${ID}:2027-01-31:window`]))?.stage).toBe("due")
  })

  it("sends a missed card late, once, within a week", () => {
    expect(dueReminder(item(), at("2027-01-04"), none)).toMatchObject({ stage: "window", late: true })
    expect(dueReminder(item(), at("2027-01-09"), none)).toBeNull()
  })

  it("drops a window card never sent once the due day comes", () => {
    expect(dueReminder(item(), at("2027-01-31"), none)).toMatchObject({ stage: "due", late: false })
  })

  it("never sends a stage from before the cycle was set", () => {
    // Added on 20 Jan, due on 31 Jan with a 30-day window: no window card, the due one only.
    const fresh = item({ remindersFrom: "2027-01-20" })
    expect(dueReminder(fresh, at("2027-01-20"), none)).toBeNull()
    expect(dueReminder(fresh, at("2027-01-31"), none)?.stage).toBe("due")
  })

  it("holds everything back while snoozed, then sends the snooze card", () => {
    const snoozed = item({ snoozedUntil: "2027-02-07" })
    expect(dueReminder(snoozed, at("2027-01-31"), none)).toBeNull()
    expect(dueReminder(snoozed, at("2027-02-07"), none)).toMatchObject({ stage: "snooze", key: `${ID}:2027-01-31:snooze-2027-02-07` })
  })

  it("starts over for the next cycle (the due date is in the key)", () => {
    const sent = new Set([`${ID}:2027-01-31:window`, `${ID}:2027-01-31:due`])
    const next = item({ dueOn: "2028-01-31", remindersFrom: "2027-01-31" })
    expect(dueReminder(next, at("2028-01-01"), sent)?.key).toBe(`${ID}:2028-01-31:window`)
  })

  it("lists items soonest due first", () => {
    const other = { ...item({ dueOn: "2027-01-03", remindDays: 0 }), id: "1b9f6c1e-4a7d-4d1e-9b0a-2c3d4e5f6a7b" }
    const list = dueReminders([item(), other], at("2027-01-05"), none)
    expect(list.map((d) => d.item.dueOn)).toEqual(["2027-01-03", "2027-01-31"])
  })

  it("works out the stage across the spring clock change", () => {
    // 29 Mar 2027 is after the change (28 Mar): 10:00 CEST = 08:00 UTC.
    const spring = item({ dueOn: "2027-03-29", remindDays: 0, remindersFrom: "2027-03-01" })
    expect(currentStage(spring, ownerClock("Europe/Prague", new Date("2027-03-29T07:59:00Z")))).toBeNull()
    expect(currentStage(spring, ownerClock("Europe/Prague", new Date("2027-03-29T08:00:00Z")))?.stage).toBe("due")
  })

  it("names the next card for the detail page", () => {
    expect(nextReminder(item(), at("2026-12-21"))).toEqual({ stage: "window", day: "2027-01-01" })
    expect(nextReminder(item(), at("2027-01-01", "10:30"))).toEqual({ stage: "due", day: "2027-01-31" })
    expect(nextReminder(item(), at("2027-02-01"))).toBeNull()
  })
})
