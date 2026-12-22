// Which way the year goes: the employer's annual settlement (roční zúčtování)
// or an own return (přiznání k dani z příjmů fyzických osob, DAP). A
// checklist, not tax advice: it names the usual reasons and says "probably".
// Pure; client-safe.
//
// The rules (zákon 586/1992 Sb., current version 1 Aug 2026; checked
// 2026-12-22, https://www.zakonyprolidi.cz/cs/1992-586):
// - § 38g(1): a return is due when taxable income (not exempt, not taxed by
//   the withholding tax) is over 50,000 CZK.
// - § 38g(2): not when the only such income was employment income from one
//   employer, or several one after another, with a signed prohlášení at each,
//   and other §§ 7–10 income was 20,000 CZK or less.
// - § 38ch(1), § 38k: the employer's settlement needs exactly that, a
//   prohlášení signed for the year by 15 February, and no own return.
// - A DPP under 12,000 CZK a month (2026) or small-scope work under 4,500 at
//   another employer, taxed by the withholding tax, doesn't stop the
//   settlement (Finanční správa, dotazy a odpovědi 2026:
//   https://financnisprava.gov.cz/cs/dane/dane/dan-z-prijmu/zamestnanci-zamestnavatele/dotazy-a-odpovedi/2026/aktualni-dotazy-a-odpovedi-k-dani-z).
// - Foreign employment income must go in an own return unless § 38f exempts
//   it (§ 38g(2)): shown as a reason to file, with a "check".
// - From tax year 2027 the thresholds rise to 100,000 / 40,000 (zákon
//   180/2026 Sb.); not applied here, the rules are checked for 2026.

import type { TaxEmployerAnswer, TaxOtherIncomeAnswer, TaxSideJobAnswer, TaxYesNoAnswer } from "@/db/schema/tax"

export type Answers = {
  employers: TaxEmployerAnswer | null
  sideJob: TaxSideJobAnswer | null
  declaration: TaxYesNoAnswer | null
  otherIncome: TaxOtherIncomeAnswer | null
  foreignIncome: TaxYesNoAnswer | null
}

export type PathKind = "file" | "settlement" | "unsure" | "incomplete"

export type Verdict = {
  kind: PathKind
  title: string
  /** Why (for "file"), or what to settle first (for "unsure"). */
  reasons: string[]
  /** Things worth knowing either way, some marked "Check". */
  notes: string[]
}

export const NOT_ADVICE = "This is a checklist, not tax advice. When in doubt, ask your employer's payroll or a tax advisor."

/** The questions that matter for these answers: the DPP follow-up only with two employers at once. */
export function openQuestions(a: Answers): (keyof Answers)[] {
  const keys: (keyof Answers)[] = ["employers", "declaration", "otherIncome", "foreignIncome"]
  if (a.employers === "parallel") keys.splice(1, 0, "sideJob")
  return keys.filter((k) => a[k] === null)
}

/** `settlementBy`: the (shifted) day to ask the employer by, "16 Feb 2026". */
export function verdictFor(a: Answers, settlementBy: string): Verdict {
  const file: string[] = []
  const unsure: string[] = []
  const notes: string[] = []

  if (a.otherIncome === "over") file.push("Other income (rent, freelance, investments, sales) over 20,000 CZK: the employer can't settle the year for you.")
  if (a.employers === "parallel" && a.sideJob === "advances")
    file.push("Two employers at the same time, both taking tax advances: only one prohlášení is allowed, so the settlement isn't possible.")
  if (a.declaration === "no") file.push("No prohlášení signed with an employer: without it there's no annual settlement, and a return is due when the income is over 50,000 CZK.")
  if (a.foreignIncome === "yes")
    file.push("Income from abroad: it goes in your own return. Check: some foreign employment income is exempt (§ 38f), ask if unsure.")

  if (a.employers === "unsure") unsure.push("Count your employers in the year, including short jobs and DPP / DPČ agreements.")
  if (a.employers === "parallel" && a.sideJob === "unsure")
    unsure.push("Check your payslips: was the second job taxed by the withholding tax (srážková daň) or with advances (zálohy)?")
  if (a.declaration === "unsure") unsure.push("Ask payroll whether you signed the prohlášení (the tax declaration form) for this year.")
  if (a.otherIncome === "unsure") unsure.push("Add up rent, freelance, investment and sale income: is it over 20,000 CZK? Exempt income doesn't count.")
  if (a.foreignIncome === "unsure") unsure.push("Check whether any income came from abroad (a foreign employer, foreign rent or investments).")

  if (a.otherIncome === "small")
    notes.push("Other income of 20,000 CZK or less doesn't need a return when the settlement applies. Check: exempt income and income taxed at source don't count towards it.")
  if (a.employers === "parallel" && a.sideJob === "withholding")
    notes.push("A small DPP taxed by the withholding tax doesn't stop the settlement. You may include it in your own return instead to have that tax counted (check whether it pays off).")
  if (a.employers === "sequential") notes.push(`Give your last employer the Potvrzení o zdanitelných příjmech from each earlier one by ${settlementBy}.`)

  if (file.length) {
    return {
      kind: "file",
      title: "You probably need to file yourself",
      reasons: file,
      notes: [...unsure.map((u) => `Also: ${u}`), ...notes.filter((n) => !n.startsWith("Give your last employer"))],
    }
  }
  if (openQuestions(a).length) {
    return { kind: "incomplete", title: "Answer the questions to see the likely path", reasons: [], notes: [] }
  }
  if (unsure.length) {
    return { kind: "unsure", title: "Not sure yet: check these first", reasons: unsure, notes }
  }
  return {
    kind: "settlement",
    title: `Your employer's annual settlement may be enough: ask by ${settlementBy}`,
    reasons: [],
    notes: [
      ...notes,
      "You can still file a return yourself, e.g. to claim something the employer can't. Then the employer doesn't settle the year.",
    ],
  }
}
