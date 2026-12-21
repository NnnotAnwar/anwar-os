import { describe, expect, it } from "vitest"
import { BIRTHDAY_KEY, birthdayKey, candidateKeys, dueBirthday, dueBirthdays } from "./reminders"

const id = "6f1c1f5e-1111-4222-8333-444455556666"
const anna = { id, birthday: { month: 12, day: 24, year: 1996 } }
const none = new Set<string>()

describe("birthday reminders", () => {
  it("sends nothing before 10:00 three days ahead", () => {
    expect(dueBirthday(anna, { today: "2026-12-20", time: "23:00" }, none)).toBeNull()
    expect(dueBirthday(anna, { today: "2026-12-21", time: "09:59" }, none)).toBeNull()
  })

  it("sends the 3-day card from 10:00, once", () => {
    const due = dueBirthday(anna, { today: "2026-12-21", time: "10:00" }, none)
    expect(due).toEqual({ id, date: "2026-12-24", stage: 3, daysLeft: 3, age: 30, late: false, key: `${id}:2026-12-24:3` })
    expect(dueBirthday(anna, { today: "2026-12-21", time: "10:01" }, new Set([due!.key]))).toBeNull()
  })

  it("sends a missed 3-day card late while the birthday is still ahead", () => {
    expect(dueBirthday(anna, { today: "2026-12-23", time: "08:00" }, none)).toMatchObject({ stage: 3, daysLeft: 1, late: true })
    // On the day, before 10:00: not the 3-day card any more, and not yet the day's.
    expect(dueBirthday(anna, { today: "2026-12-24", time: "09:00" }, none)).toBeNull()
  })

  it("sends the day's card from 10:00 on the day, never the day after", () => {
    expect(dueBirthday(anna, { today: "2026-12-24", time: "10:00" }, new Set([`${id}:2026-12-24:3`]))).toMatchObject({
      stage: 0,
      daysLeft: 0,
      late: false,
    })
    expect(dueBirthday(anna, { today: "2026-12-24", time: "18:00" }, none)).toMatchObject({ stage: 0 })
    // The next day the next birthday is a year away.
    expect(dueBirthday(anna, { today: "2026-12-25", time: "10:00" }, none)).toBeNull()
  })

  it("skips people without a birthday and orders by the soonest", () => {
    const ben = { id: "7f1c1f5e-1111-4222-8333-444455556666", birthday: { month: 12, day: 22, year: null } }
    const clock = { today: "2026-12-21", time: "12:00" }
    const due = dueBirthdays([anna, { id: "x", birthday: null }, ben], clock, none)
    expect(due.map((d) => [d.person.id, d.daysLeft, d.age])).toEqual([
      [ben.id, 1, null],
      [id, 3, 30],
    ])
  })

  it("asks only about the next birthday's keys, which the ack pattern accepts", () => {
    const keys = candidateKeys(anna, "2026-12-21")
    expect(keys).toEqual([birthdayKey(id, "2026-12-24", 3), birthdayKey(id, "2026-12-24", 0)])
    for (const key of keys) expect(BIRTHDAY_KEY.test(key)).toBe(true)
    expect(BIRTHDAY_KEY.test(`${id}:2026-12-24:7`)).toBe(false)
  })
})
