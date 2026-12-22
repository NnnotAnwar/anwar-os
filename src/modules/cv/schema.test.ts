import { describe, expect, it } from "vitest"
import { datesInOrder, END_BEFORE_START, saveEntryInput } from "./schema"

const job = (startOn: string, endOn: string) => ({
  kind: "experience" as const,
  id: null,
  fields: { role: "Developer", organization: "Acme", location: "", startOn, endOn, description: "", isPublic: true },
})
const school = (startOn: string, endOn: string) => ({
  kind: "education" as const,
  id: null,
  fields: { institution: "VŠCHT", degree: "", location: "", startOn, endOn, description: "", isPublic: true },
})

describe("CV entry dates", () => {
  it("refuses an end date before the start date, on the end date", () => {
    for (const entry of [job("2024-09", "2023-06"), school("2024-09-01", "2024-08-01")]) {
      const parsed = saveEntryInput.safeParse(entry)
      expect(parsed.success).toBe(false)
      expect(parsed.error!.issues).toEqual([expect.objectContaining({ message: END_BEFORE_START, path: ["fields", "endOn"] })])
    }
  })

  it("accepts the same month, a later end, no end (ongoing) and an end without a start", () => {
    for (const [start, end] of [
      ["2024-09", "2024-09"],
      ["2024-09", "2025-01"],
      ["2024-09", ""],
      ["", "2023-06"],
      ["", ""],
    ] as const) {
      expect(saveEntryInput.safeParse(job(start, end)).success).toBe(true)
      expect(saveEntryInput.safeParse(school(start, end)).success).toBe(true)
    }
  })

  it("compares months whatever the form: YYYY-MM or YYYY-MM-01", () => {
    expect(datesInOrder({ startOn: "2024-09-01", endOn: "2024-09" })).toBe(true)
    expect(datesInOrder({ startOn: "2024-09", endOn: "2024-08-01" })).toBe(false)
    expect(datesInOrder({ startOn: "2023-12", endOn: "2024-01" })).toBe(true)
    expect(datesInOrder({ startOn: null, endOn: "2024-01" })).toBe(true)
  })

  it("still reports a missing role first", () => {
    const parsed = saveEntryInput.safeParse({ ...job("2024-09", "2023-06"), fields: { ...job("2024-09", "2023-06").fields, role: "" } })
    expect(parsed.error!.issues[0]!.message).toBe("Add the role or job title.")
  })
})
