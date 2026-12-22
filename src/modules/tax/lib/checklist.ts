// The papers a tax year usually needs. A new year starts with the common ones;
// the rest are suggested when the answers point to them. Each can be marked
// "not needed". Pure; client-safe. Sources and figures: ./rules.ts and
// ./path.ts (checked 2026-12-22).

import type { TaxFilingMethod } from "@/db/schema/tax"
import type { Answers } from "./path"

export type PaperTemplate = {
  /** Stored as tax_items.kind. */
  id: string
  title: string
  czech: string
  /** Who issues it, when, what it's for. */
  hint: string
  /** The rule it backs up (./rules.ts), if any. */
  rule: string | null
  /** On every new year's checklist. */
  starter: boolean
  /** Suggested for these answers (when not on the list yet). */
  suggest?: (answers: Answers, filing: TaxFilingMethod) => boolean
}

const filesOwn = (a: Answers, filing: TaxFilingMethod) =>
  filing === "paper" || filing === "electronic" || filing === "advisor" || a.otherIncome === "over" || a.foreignIncome === "yes"

export const papers: PaperTemplate[] = [
  {
    id: "employer-income",
    title: "Income confirmation from the employer",
    czech: "Potvrzení o zdanitelných příjmech ze závislé činnosti",
    hint: "One from each employer you had in the year, including short jobs and DPP. Ask payroll in writing; they have to issue it. Needed for your own return, and for the settlement if you changed jobs.",
    rule: null,
    starter: true,
  },
  {
    id: "declaration",
    title: "Signed taxpayer's declaration",
    czech: "Prohlášení poplatníka daně",
    hint: "Signed with one employer at a time; it gives you the basic credit every month. The settlement needs it for the year, signed by 15 February.",
    rule: "basic-credit",
    starter: true,
  },
  {
    id: "settlement-request",
    title: "Request for the annual settlement",
    czech: "Žádost o provedení ročního zúčtování",
    hint: "Part of the prohlášení form. Hand it to your last employer by 15 February, with the Potvrzení from earlier ones.",
    rule: null,
    starter: false,
    suggest: (a, filing) => filing === "employer" || (filing === "undecided" && a.declaration === "yes"),
  },
  {
    id: "pension",
    title: "Pension savings confirmation",
    czech: "Potvrzení o příspěvcích na penzijní připojištění / doplňkové penzijní spoření",
    hint: "From your pension company, usually sent in January. Only the part of each month's contribution above 1,700 CZK counts.",
    rule: "retirement",
    starter: true,
  },
  {
    id: "life-insurance",
    title: "Life insurance confirmation",
    czech: "Potvrzení o zaplaceném pojistném na soukromé životní pojištění",
    hint: "From the insurer, for a policy that qualifies for the deduction (it says so on the confirmation).",
    rule: "retirement",
    starter: true,
  },
  {
    id: "dip-care",
    title: "DIP or long-term care insurance confirmation",
    czech: "Dlouhodobý investiční produkt / pojištění dlouhodobé péče",
    hint: "From the provider. Counts towards the same 48,000 CZK limit as pension savings and life insurance.",
    rule: "retirement",
    starter: false,
  },
  {
    id: "donations",
    title: "Donation receipts",
    czech: "Potvrzení o daru",
    hint: "One per gift, from the charity or organisation. Blood donations: the confirmation from the transfusion service.",
    rule: "donations",
    starter: true,
  },
  {
    id: "mortgage",
    title: "Mortgage interest confirmation",
    czech: "Potvrzení o zaplacených úrocích z úvěru na bydlení",
    hint: "From the bank or building society, for the year. The first time also the loan contract and proof of ownership (výpis z katastru) or the lease.",
    rule: "mortgage",
    starter: true,
  },
  {
    id: "children",
    title: "Child benefit papers",
    czech: "Daňové zvýhodnění na dítě",
    hint: "The child's details (no birth number here), and a confirmation that the other parent doesn't claim the same child.",
    rule: "children",
    starter: false,
  },
  {
    id: "spouse",
    title: "Spouse credit papers",
    czech: "Sleva na manžela / manželku",
    hint: "Your spouse's income for the year (68,000 CZK or less) and the child under 3 you live with.",
    rule: "spouse",
    starter: false,
  },
  {
    id: "other-income",
    title: "Records of other income",
    czech: "Příjmy podle § 7–10: pronájem, podnikání, kapitálové a ostatní příjmy",
    hint: "Rent received and its costs, freelance invoices and expenses, broker statements, sales. Over 20,000 CZK means an own return.",
    rule: "filing-threshold",
    starter: false,
    suggest: (a) => a.otherIncome === "small" || a.otherIncome === "over" || a.otherIncome === "unsure",
  },
  {
    id: "foreign-income",
    title: "Foreign income papers",
    czech: "Příjmy ze zahraničí",
    hint: "The foreign employer's or payer's statement and proof of tax paid abroad.",
    rule: "filing-threshold",
    starter: false,
    suggest: (a) => a.foreignIncome === "yes" || a.foreignIncome === "unsure",
  },
  {
    id: "advisor-poa",
    title: "Power of attorney for the tax advisor",
    czech: "Plná moc pro daňového poradce",
    hint: "It has to reach the tax office by the paper deadline (usually 1 April) for the 1 July deadline to apply.",
    rule: null,
    starter: false,
    suggest: (_a, filing) => filing === "advisor",
  },
  {
    id: "last-return",
    title: "Last year's return",
    czech: "Loňské daňové přiznání",
    hint: "Handy for the figures that carry over (e.g. the mortgage deduction) and for the advisor.",
    rule: null,
    starter: false,
    suggest: (a, filing) => filesOwn(a, filing),
  },
]

export const paperById = (id: string) => papers.find((p) => p.id === id) ?? null

/** Library papers suggested for these answers that the year doesn't have yet. */
export function suggestedPapers(answers: Answers, filing: TaxFilingMethod, have: readonly string[]): PaperTemplate[] {
  const taken = new Set(have)
  return papers.filter((p) => !p.starter && !taken.has(p.id) && p.suggest?.(answers, filing))
}

/** Library papers not on the year yet (the "Add a paper" list). The employer one can repeat: one per employer. */
export function addablePapers(have: readonly string[]): PaperTemplate[] {
  const taken = new Set(have)
  return papers.filter((p) => p.id === "employer-income" || !taken.has(p.id))
}
