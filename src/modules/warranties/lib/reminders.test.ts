import { describe, expect, it } from "vitest"
import { candidateKeys, currentStage, dueReminder, dueReminders, nextReminder, REMINDER_KEY, reminderStages, type ScheduledItem } from "./reminders"

const ID = "0b9f6c1e-4a7d-4d1e-9b0a-2c3d4e5f6a7b"
const item = (over: Partial<ScheduledItem> = {}): ScheduledItem => ({
  id: ID,
  endsOn: "2027-01-14",
  remindersFrom: "2026-11-01",
  claimed: false,
  ...over,
})
const at = (today: string, time = "10:00") => ({ today, time })
const none = new Set<string>()

describe("warranty reminder stages", () => {
  it("are 30 and 7 days before the end, none once claimed", () => {
    expect(reminderStages(item())).toEqual([
      { days: 30, day: "2026-12-15" },
      { days: 7, day: "2027-01-07" },
    ])
    expect(reminderStages(item({ claimed: true }))).toEqual([])
  })

  it("makes keys the ack endpoint accepts", () => {
    const keys = candidateKeys(item())
    expect(keys).toEqual([`${ID}:2027-01-14:30`, `${ID}:2027-01-14:7`])
    for (const key of keys) expect(REMINDER_KEY.test(key)).toBe(true)
    expect(REMINDER_KEY.test(`${ID}:2027-01-14:14`)).toBe(false)
  })
})

describe("what's due", () => {
  it("sends the 30-day card at 10:00 on its day, not before", () => {
    expect(dueReminder(item(), at("2026-12-15", "09:59"), none)).toBeNull()
    expect(dueReminder(item(), at("2026-12-15"), none)).toEqual({ id: ID, stage: 30, sendOn: "2026-12-15", late: false, key: `${ID}:2027-01-14:30` })
  })

  it("sends a card once: a delivered key isn't sent again", () => {
    expect(dueReminder(item(), at("2026-12-16"), new Set([`${ID}:2027-01-14:30`]))).toBeNull()
  })

  it("sends a missed card late, within a week", () => {
    expect(dueReminder(item(), at("2026-12-20"), none)).toMatchObject({ stage: 30, late: true, sendOn: "2026-12-15" })
    expect(dueReminder(item(), at("2026-12-23"), none)).toBeNull()
  })

  it("drops the 30-day card once the 7-day one is reached", () => {
    expect(currentStage(item(), at("2027-01-07"))).toEqual({ days: 7, day: "2027-01-07" })
    expect(dueReminder(item(), at("2027-01-07"), none)?.key).toBe(`${ID}:2027-01-14:7`)
  })

  it("never sends stages from before the purchase was added, or after it ended", () => {
    const late = item({ remindersFrom: "2027-01-04" })
    expect(dueReminder(late, at("2027-01-05"), none)).toBeNull()
    expect(dueReminder(late, at("2027-01-07"), none)?.stage).toBe(7)
    expect(dueReminder(item(), at("2027-01-15"), none)).toBeNull()
  })

  it("sends nothing for a claimed purchase", () => {
    expect(dueReminder(item({ claimed: true }), at("2027-01-07"), none)).toBeNull()
  })

  it("sorts the due cards by the end date", () => {
    const other = item({ id: "1b9f6c1e-4a7d-4d1e-9b0a-2c3d4e5f6a7b", endsOn: "2027-01-10", remindersFrom: "2026-01-01" })
    const due = dueReminders([item(), other], at("2027-01-07"), none)
    expect(due.map((d) => d.item.endsOn)).toEqual(["2027-01-10", "2027-01-14"])
  })
})

describe("the next reminder", () => {
  it("is the first stage not reached yet", () => {
    expect(nextReminder(item(), at("2026-12-01"))).toEqual({ days: 30, day: "2026-12-15" })
    expect(nextReminder(item(), at("2026-12-15", "10:00"))).toEqual({ days: 7, day: "2027-01-07" })
    expect(nextReminder(item(), at("2027-01-08"))).toBeNull()
    expect(nextReminder(item({ claimed: true }), at("2026-12-01"))).toBeNull()
  })
})
