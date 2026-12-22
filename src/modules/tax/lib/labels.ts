// Words for the stored values, shared by the page, the PDF and search. Pure; client-safe.
import type {
  TaxEmployerAnswer,
  TaxFilingMethod,
  TaxItemStatus,
  TaxOtherIncomeAnswer,
  TaxSideJobAnswer,
  TaxYesNoAnswer,
} from "@/db/schema/tax"
import type { Answers } from "./path"

export const statusLabels: Record<TaxItemStatus, string> = {
  missing: "To get",
  requested: "Requested",
  ready: "Have it",
  not_needed: "Not needed",
}

export const filingLabels: Record<TaxFilingMethod, string> = {
  undecided: "Not decided",
  employer: "Employer's settlement",
  paper: "Own return, paper",
  electronic: "Own return, electronic",
  advisor: "Through a tax advisor",
}

type Question<K extends keyof Answers, V extends string> = {
  key: K
  label: string
  hint: string
  options: readonly (readonly [V, string])[]
}

export const questions = [
  {
    key: "employers",
    label: "Did you have more than one employer?",
    hint: "Count every job in the year, including DPP and DPČ agreements.",
    options: [
      ["one", "One"],
      ["sequential", "Several, one after another"],
      ["parallel", "Two or more at the same time"],
      ["unsure", "Not sure"],
    ],
  } satisfies Question<"employers", TaxEmployerAnswer>,
  {
    key: "sideJob",
    label: "Was the second job only a small DPP taxed by the withholding tax?",
    hint: "Srážková daň: in 2026 a DPP under 12,000 CZK a month without a prohlášení. Your payslip says “srážková daň” or “záloha”.",
    options: [
      ["withholding", "Yes, withholding tax"],
      ["advances", "No, tax advances"],
      ["unsure", "Not sure"],
    ],
  } satisfies Question<"sideJob", TaxSideJobAnswer>,
  {
    key: "declaration",
    label: "Did you sign the prohlášení?",
    hint: "The taxpayer's declaration (prohlášení poplatníka) with your employer, for the months you worked there.",
    options: [
      ["yes", "Yes"],
      ["no", "No"],
      ["unsure", "Not sure"],
    ],
  } satisfies Question<"declaration", TaxYesNoAnswer>,
  {
    key: "otherIncome",
    label: "Other income: rent, freelance, investments, sales?",
    hint: "Income outside employment (§§ 7–10), before costs. Exempt income doesn't count.",
    options: [
      ["none", "None"],
      ["small", "20,000 CZK or less"],
      ["over", "Over 20,000 CZK"],
      ["unsure", "Not sure"],
    ],
  } satisfies Question<"otherIncome", TaxOtherIncomeAnswer>,
  {
    key: "foreignIncome",
    label: "Any income from abroad?",
    hint: "A foreign employer, rent or investments abroad.",
    options: [
      ["no", "No"],
      ["yes", "Yes"],
      ["unsure", "Not sure"],
    ],
  } satisfies Question<"foreignIncome", TaxYesNoAnswer>,
] as const

/** "Two or more at the same time" for an answer, or "Not answered". */
export function answerLabel(key: keyof Answers, value: string | null) {
  if (value === null) return "Not answered"
  const q = questions.find((q) => q.key === key)
  return (q?.options as readonly (readonly [string, string])[] | undefined)?.find(([v]) => v === value)?.[1] ?? value
}
