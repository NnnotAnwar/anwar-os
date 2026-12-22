// What can lower the tax, for the tax year the rules were checked for. A
// reference list for the checklist, not a calculator: nothing here is summed
// into a tax. Pure; client-safe.
//
// Checked on 2026-12-22 against the official instructions for the 2026
// return (pokyny k vyplnění DAP 25 5405/1, vzor 34:
// https://adisspr.mfcr.cz/dpr/adis/idpr_pub/dpf/dp7/doc/pokyny_dap_2026.pdf),
// zákon 586/1992 Sb. as in force from 1 Aug 2026
// (https://www.zakonyprolidi.cz/cs/1992-586) and the Finanční správa's news.
//
// Left out on purpose, because they don't exist for tax year 2026:
// - the student credit (sleva na studenta) and školkovné (sleva za umístění
//   dítěte): abolished from tax year 2024 by the consolidation package (zákon
//   349/2023 Sb.); the 2026 form's rows 69, 69a and 69b are "neobsazeno".
//   Zákon 180/2026 Sb. brings both back from tax year 2027 only.
// - union fees (členské příspěvky odborové organizaci) and further-education
//   exam fees (úhrady za zkoušky): abolished from tax year 2024 (349/2023 Sb.);
//   no longer in § 15, no rows in the 2026 form.
// Source for the 2024 abolitions:
// https://financnisprava.gov.cz/cs/financni-sprava/media-a-verejnost/tiskove-zpravy-gfr/tiskove-zpravy-2025/vyplnujete-danove-priznani-pozor-zmeny-od-2024

export const RULES_YEAR = 2026
export const RULES_CHECKED_ON = "2026-12-22"

export type RuleStatus = "verified" | "check"

export type Rule = {
  id: string
  /** "Deduction" lowers the tax base; "Credit" lowers the tax itself. */
  kind: "deduction" | "credit" | "info"
  title: string
  czech: string
  /** The 2026 figures and conditions, in a sentence or two. */
  detail: string
  /** "verified" = read in the 2026 instructions or law; "check" = shown as something to confirm. */
  status: RuleStatus
  source: string
}

const POKYNY = "https://adisspr.mfcr.cz/dpr/adis/idpr_pub/dpf/dp7/doc/pokyny_dap_2026.pdf"
const ZDP = "https://www.zakonyprolidi.cz/cs/1992-586"

export const rules: Rule[] = [
  {
    id: "basic-credit",
    kind: "credit",
    title: "Basic credit",
    czech: "základní sleva na poplatníka",
    detail: "30,840 CZK a year for everyone. The employer applies it monthly when you sign the prohlášení.",
    status: "verified",
    source: POKYNY,
  },
  {
    id: "children",
    kind: "credit",
    title: "Child benefit",
    czech: "daňové zvýhodnění na vyživované dítě",
    detail: "15,204 CZK for the first child, 22,320 for the second, 27,840 for each further one (doubled with ZTP/P). Only one parent claims each child.",
    status: "verified",
    source: POKYNY,
  },
  {
    id: "spouse",
    kind: "credit",
    title: "Spouse credit",
    czech: "sleva na manžela / manželku",
    detail: "24,840 CZK (49,680 with ZTP/P) when you live with your spouse and your child under 3, and the spouse's own income was 68,000 CZK or less. Per month the conditions held.",
    status: "verified",
    source: POKYNY,
  },
  {
    id: "disability",
    kind: "credit",
    title: "Disability credits",
    czech: "sleva na invaliditu, držitel ZTP/P",
    detail: "2,520 CZK (1st or 2nd degree), 5,040 (3rd degree), 16,140 for a ZTP/P card holder.",
    status: "verified",
    source: POKYNY,
  },
  {
    id: "donations",
    kind: "deduction",
    title: "Donations",
    czech: "bezúplatná plnění (dary), § 15(1)",
    detail:
      "Gifts to charities, schools, health care and similar: together over 2 % of the tax base or at least 1,000 CZK, up to 30 % of the base for 2026. A blood donation counts as 3,000 CZK.",
    status: "verified",
    source: "https://financnisprava.gov.cz/cs/financni-sprava/novinky/novinky-2025/dary-a-dane-zvyseny-odpocet-prodlouzen",
  },
  {
    id: "mortgage",
    kind: "deduction",
    title: "Housing loan interest",
    czech: "úroky z úvěru na bytové potřeby, § 15(3)",
    detail:
      "Interest paid on a mortgage or building-savings loan for your own housing: up to 150,000 CZK a household (300,000 for housing acquired before 2021). New for 2026: your share of a housing cooperative's loan interest.",
    status: "verified",
    source: POKYNY,
  },
  {
    id: "retirement",
    kind: "deduction",
    title: "Retirement products and long-term care insurance",
    czech: "produkty spoření na stáří, pojištění dlouhodobé péče, § 15(5)–(7), § 15c",
    detail:
      "Pension savings (penzijní připojištění, DPS), private life insurance, DIP and long-term care insurance: up to 48,000 CZK together. For pension savings only the part of each month's contribution above 1,700 CZK counts.",
    status: "verified",
    source: ZDP,
  },
  {
    id: "tips",
    kind: "info",
    title: "Tips",
    czech: "spropitné",
    detail:
      "For 2026 tips are taxable income like wages: there is no exemption yet. Zákon 180/2026 Sb. exempts restaurant tips from 2027. Check how yours were paid out and whether the employer already taxed them.",
    status: "check",
    source: "https://www.zakonyprolidi.cz/cs/2026-180",
  },
  {
    id: "filing-threshold",
    kind: "info",
    title: "Who must file",
    czech: "povinnost podat přiznání, § 38g",
    detail:
      "Taxable income over 50,000 CZK, unless it was only wages from employers with a signed prohlášení (one at a time) and other income was 20,000 CZK or less. From 2027 the limits rise to 100,000 / 40,000.",
    status: "verified",
    source: ZDP,
  },
]

export const ruleById = (id: string) => rules.find((r) => r.id === id) ?? null

/** Shown on every year that isn't the one the rules were checked for. */
export function rulesNote(year: number) {
  return year === RULES_YEAR
    ? null
    : `The rules and figures here were checked for tax year ${RULES_YEAR}. For ${year}, treat them as "check": amounts and credits change between years.`
}
