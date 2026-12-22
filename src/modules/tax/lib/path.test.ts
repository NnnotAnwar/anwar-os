import { describe, expect, it } from "vitest"
import { addablePapers, papers, suggestedPapers } from "./checklist"
import { openQuestions, verdictFor, type Answers } from "./path"
import { looksLikeBirthNumber } from "./personal-id"
import { ruleById } from "./rules"

const blank: Answers = { employers: null, sideJob: null, declaration: null, otherIncome: null, foreignIncome: null }
const simple: Answers = { employers: "one", sideJob: null, declaration: "yes", otherIncome: "none", foreignIncome: "no" }
const by = "15 Feb 2027"

describe("which path", () => {
  it("asks first, then points one employer with a prohlášení and nothing else to the settlement", () => {
    expect(verdictFor(blank, by).kind).toBe("incomplete")
    expect(openQuestions(blank)).toEqual(["employers", "declaration", "otherIncome", "foreignIncome"])
    const v = verdictFor(simple, by)
    expect(v.kind).toBe("settlement")
    expect(v.title).toContain("ask by 15 Feb 2027")
  })

  it("says file yourself for other income over 20,000, two parallel employers with advances, no prohlášení or foreign income", () => {
    expect(verdictFor({ ...simple, otherIncome: "over" }, by).kind).toBe("file")
    expect(verdictFor({ ...simple, employers: "parallel", sideJob: "advances" }, by).kind).toBe("file")
    expect(verdictFor({ ...simple, declaration: "no" }, by).kind).toBe("file")
    const foreign = verdictFor({ ...simple, foreignIncome: "yes" }, by)
    expect(foreign.kind).toBe("file")
    expect(foreign.title).toBe("You probably need to file yourself")
    // A reason to file wins even with questions still open.
    expect(verdictFor({ ...blank, otherIncome: "over" }, by).kind).toBe("file")
  })

  it("asks the DPP follow-up only for two employers at once; a withholding-taxed DPP keeps the settlement", () => {
    const parallel = { ...simple, employers: "parallel" as const }
    expect(openQuestions(parallel)).toEqual(["sideJob"])
    expect(verdictFor(parallel, by).kind).toBe("incomplete")
    const dpp = verdictFor({ ...parallel, sideJob: "withholding" }, by)
    expect(dpp.kind).toBe("settlement")
    expect(dpp.notes.join(" ")).toContain("withholding tax")
  })

  it("turns 'not sure' answers into things to check", () => {
    const v = verdictFor({ ...simple, declaration: "unsure" }, by)
    expect(v.kind).toBe("unsure")
    expect(v.reasons[0]).toContain("prohlášení")
  })

  it("reminds a job changer to hand in the earlier Potvrzení by the settlement day", () => {
    expect(verdictFor({ ...simple, employers: "sequential" }, by).notes[0]).toContain(by)
  })
})

describe("the checklist library", () => {
  it("links each paper to a rule that exists and keeps ids storable", () => {
    for (const p of papers) {
      expect(p.id).toMatch(/^[a-z0-9-]{1,40}$/)
      if (p.rule) expect(ruleById(p.rule)).not.toBeNull()
    }
  })

  it("suggests papers from the answers and the filing method, once", () => {
    const ids = (list: { id: string }[]) => list.map((p) => p.id)
    expect(ids(suggestedPapers({ ...simple, otherIncome: "over" }, "electronic", []))).toEqual(["other-income", "last-return"])
    expect(ids(suggestedPapers(simple, "advisor", ["last-return"]))).toEqual(["advisor-poa"])
    expect(ids(suggestedPapers(simple, "employer", []))).toEqual(["settlement-request"])
    // One Potvrzení per employer: always addable again.
    expect(ids(addablePapers(["employer-income", "donations"]))).toContain("employer-income")
    expect(ids(addablePapers(["employer-income", "donations"]))).not.toContain("donations")
  })
})

describe("birth numbers are refused", () => {
  it("spots YYMMDD/XXXX and checksummed ten digits, not phone numbers or amounts", () => {
    expect(looksLikeBirthNumber("RČ 905123/1234")).toBe(true)
    expect(looksLikeBirthNumber("rodné číslo 856212 / 123")).toBe(true)
    // 7801011218 is divisible by 11 with a valid date.
    expect(looksLikeBirthNumber("7801011218")).toBe(true)
    expect(looksLikeBirthNumber("7801011219")).toBe(false)
    expect(looksLikeBirthNumber("call 777123456")).toBe(false)
    expect(looksLikeBirthNumber("Paid 12 500 CZK on 2026-03-01, invoice 2026/0042")).toBe(false)
    expect(looksLikeBirthNumber("ref 991399/1234")).toBe(false)
  })
})
