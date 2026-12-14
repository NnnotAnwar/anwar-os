import { describe, expect, it } from "vitest"
import { advanceTax, advanceTaxBase, calculatePayroll, childCredit, type PayrollInput } from "./czech-payroll"

const base: PayrollInput = {
  contract: "hpp",
  gross: 45_000,
  declaration: true,
  children: 0,
  childrenZtpp: 0,
  disability: "none",
  card: "none",
  stateInsured: false,
}
const run = (patch: Partial<PayrollInput>) => calculatePayroll({ ...base, ...patch })

describe("calculatePayroll, employment (HPP)", () => {
  it("45 000 with the declaration, no children", () => {
    const r = run({})
    expect(r.social).toBe(3_195)
    expect(r.health).toBe(2_025)
    expect(r.taxMode).toBe("advance")
    expect(r.taxBeforeCredits).toBe(6_750)
    expect(r.credits).toEqual({ taxpayer: 2_570, disability: 0, children: 0 })
    expect(r.tax).toBe(4_180)
    expect(r.net).toBe(35_600)
    expect(r.employer).toEqual({ social: 11_160, health: 4_050, cost: 60_210 })
  })

  it("45 000 with one child", () => {
    const r = run({ children: 1 })
    expect(r.tax).toBe(2_913)
    expect(r.credits.children).toBe(1_267)
    expect(r.net).toBe(36_867)
  })

  it("45 000 without the declaration: no credits", () => {
    const r = run({ declaration: false })
    expect(r.taxMode).toBe("advance")
    expect(r.tax).toBe(6_750)
    expect(r.net).toBe(33_030)
  })

  it("200 000: 23 % above 146 901", () => {
    const r = run({ gross: 200_000 })
    expect(r.social).toBe(14_200)
    expect(r.health).toBe(9_000)
    expect(r.tax).toBe(31_678)
    expect(r.net).toBe(145_122)
  })

  it("15 000: tops health insurance up to the minimum wage", () => {
    const r = run({ gross: 15_000 })
    expect(r.social).toBe(1_065)
    expect(r.healthTopUp).toBe(999)
    expect(r.health).toBe(1_674)
    expect(r.tax).toBe(0)
    expect(r.net).toBe(12_261)
  })

  it("15 000: no top-up when the state insures them or they hold a ZTP card", () => {
    expect(run({ gross: 15_000, stateInsured: true }).health).toBe(675)
    expect(run({ gross: 15_000, card: "ztp" }).health).toBe(675)
  })

  it("pays a child bonus when the credit exceeds the tax", () => {
    // Tax 6 750 − 2 570 = 4 180; three children claim 1 267 + 1 860 + 2 320 = 5 447.
    const r = run({ children: 3 })
    expect(r.credits.children).toBe(4_180)
    expect(r.tax).toBe(0)
    expect(r.childBonus).toBe(1_267)
    expect(r.net).toBe(45_000 - 3_195 - 2_025 + 1_267)
  })

  it("holds back a bonus under 50 CZK or below half the minimum wage", () => {
    // 20 000: tax 3 000 − 2 570 = 430; three children (5 447) leave 5 017 of bonus.
    const r = run({ gross: 20_000, children: 3, stateInsured: true })
    expect(r.childBonus).toBe(5_017)
    const low = run({ gross: 11_000, children: 1, stateInsured: true })
    expect(low.childBonus).toBe(0)
    expect(low.childBonusUnpaid).toBe(1_267)
  })

  it("applies disability credits before child credits", () => {
    const r = run({ disability: "degree3", card: "ztpp" })
    expect(r.credits.disability).toBe(420 + 1_345)
    expect(r.tax).toBe(6_750 - 2_570 - 420 - 1_345)
  })
})

describe("calculatePayroll, DPP and DPČ", () => {
  it("DPP 10 000 without the declaration: final 15 % withholding, no insurance", () => {
    const r = run({ contract: "dpp", gross: 10_000, declaration: false })
    expect(r.insured).toBe(false)
    expect(r.taxMode).toBe("withholding")
    expect(r.tax).toBe(1_500)
    expect(r.net).toBe(8_500)
    expect(r.employer.cost).toBe(10_000)
  })

  it("DPP 10 000 with the declaration: the credit wipes the tax", () => {
    const r = run({ contract: "dpp", gross: 10_000 })
    expect(r.taxMode).toBe("advance")
    expect(r.tax).toBe(0)
    expect(r.net).toBe(10_000)
  })

  it("DPP 15 000, student, no declaration: insured, advance tax", () => {
    const r = run({ contract: "dpp", gross: 15_000, declaration: false, stateInsured: true })
    expect(r.insured).toBe(true)
    expect(r.social).toBe(1_065)
    expect(r.health).toBe(675)
    expect(r.taxMode).toBe("advance")
    expect(r.tax).toBe(2_250)
    expect(r.net).toBe(11_010)
  })

  it("DPČ 4 000 without the declaration: withholding", () => {
    const r = run({ contract: "dpc", gross: 4_000, declaration: false })
    expect(r.insured).toBe(false)
    expect(r.tax).toBe(600)
    expect(r.net).toBe(3_400)
  })

  it("DPČ 8 000, student", () => {
    const without = run({ contract: "dpc", gross: 8_000, declaration: false, stateInsured: true })
    expect(without.social).toBe(568)
    expect(without.health).toBe(360)
    expect(without.tax).toBe(1_200)
    expect(without.net).toBe(5_872)
    expect(run({ contract: "dpc", gross: 8_000, stateInsured: true }).net).toBe(7_072)
  })

  it("withholding rounds down to whole crowns", () => {
    expect(run({ contract: "dpp", gross: 9_999.9, declaration: false }).tax).toBe(1_499)
  })
})

describe("helpers", () => {
  it("rounds the advance base up to hundreds above 100 CZK", () => {
    expect(advanceTaxBase(45_001)).toBe(45_100)
    expect(advanceTaxBase(45_000)).toBe(45_000)
    expect(advanceTaxBase(99.2)).toBe(100)
    expect(advanceTaxBase(100.5)).toBe(200)
  })

  it("taxes the part above 146 901 at 23 %", () => {
    expect(advanceTax(146_900)).toBe(22_035)
    expect(advanceTax(200_000)).toBe(34_248)
  })

  it("doubles the credit for children with a ZTP/P card, counting them last", () => {
    expect(childCredit(0, 0)).toBe(0)
    expect(childCredit(4, 0)).toBe(1_267 + 1_860 + 2_320 + 2_320)
    expect(childCredit(1, 1)).toBe(1_267 + 2 * 1_860)
    expect(childCredit(0, 1)).toBe(2 * 1_267)
  })
})
