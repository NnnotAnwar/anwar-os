/**
 * Czech payroll for 2026: gross monthly pay to net pay for an employment
 * contract (HPP), a DPP or a DPČ, plus the employer's cost. One month from one
 * employer; no yearly tax settlement.
 */

/**
 * Every 2026 figure the calculation uses. Sources:
 * - Income tax act 586/1992 Sb. (ZDP) §6, §16, §35ba, §35c, §36, §38h, zakonyprolidi.cz
 * - Health insurance premiums act 592/1992 Sb., zakonyprolidi.cz; vzp.cz
 * - Social insurance premiums act 589/1992 Sb. and sickness insurance act 187/2006 Sb., zakonyprolidi.cz; cssz.gov.cz
 * - Average wage, minimum wage and insurance thresholds for 2026: mpsv.gov.cz, cssz.gov.cz
 */
export const PAYROLL_2026 = {
  year: 2026,
  averageWage: 48_967,
  minimumWage: 22_400,
  /** Yearly cap on the social insurance base (48 × average wage). Not applied month by month here. */
  maxSocialBaseYear: 2_350_416,
  social: {
    /** 6.5 % pension + 0.6 % sickness. */
    employee: 0.071,
    employer: 0.248,
  },
  health: {
    /** Employee pays a third of it, the employer two thirds. No maximum base. */
    total: 0.135,
    /** The minimum wage: below it the employee tops health insurance up, unless the state also insures them. */
    minimumBase: 22_400,
  },
  tax: {
    rate: 0.15,
    highRate: 0.23,
    /** Monthly base above which 23 % applies: 3 × average wage (§38h(2)). */
    highRateFrom: 146_901,
  },
  /** Monthly tax credits. There is no student credit in 2026 (it returns in 2027). */
  credits: {
    taxpayer: 2_570,
    disability12: 210,
    disability3: 420,
    ztpp: 1_345,
    /** 1st, 2nd, 3rd and every further child; doubled for a child with a ZTP/P card. */
    children: [1_267, 1_860, 2_320],
  },
  childBonus: {
    /** Paid monthly only from this amount... */
    minimum: 50,
    /** ...and only when gross pay is at least half the minimum wage. */
    minimumGross: 11_200,
  },
  /** Gross pay from one employer from which a DPP or DPČ is insured. */
  insuredFrom: { dpp: 12_000, dpc: 4_500 },
  /** Without the declaration, gross pay below this is taxed by a final 15 % withholding tax. */
  withholdingBelow: { hpp: 4_500, dpp: 12_000, dpc: 4_500 },
  dppHoursPerYear: 300,
} as const

export type ContractType = "hpp" | "dpp" | "dpc"
/** Disability pension: none, 1st or 2nd degree, 3rd degree. */
export type DisabilityPension = "none" | "degree12" | "degree3"
export type DisabilityCard = "none" | "ztp" | "ztpp"

export interface PayrollInput {
  contract: ContractType
  /** Gross monthly pay from this employer, CZK. */
  gross: number
  /** Signed the tax declaration (prohlášení poplatníka) with this employer. */
  declaration: boolean
  /** Children without a ZTP/P card. */
  children: number
  /** Children with a ZTP/P card. */
  childrenZtpp: number
  disability: DisabilityPension
  card: DisabilityCard
  /** The state also pays health insurance for them (student, pensioner, parental leave…). */
  stateInsured: boolean
}

export interface PayrollResult {
  gross: number
  /** Whether social and health insurance apply at all. */
  insured: boolean
  social: number
  /** Employee's health insurance, top-up included. */
  health: number
  /** The part of `health` that tops up to the minimum base. */
  healthTopUp: number
  taxMode: "advance" | "withholding"
  /** The rounded tax base (advance) or the whole crowns taxed (withholding). */
  taxBase: number
  taxBeforeCredits: number
  /** Credits that reduced the tax, each as applied (not as claimed). */
  credits: { taxpayer: number; disability: number; children: number }
  /** Final tax for the month, after credits. */
  tax: number
  /** Child bonus paid with this month's pay. */
  childBonus: number
  /** A bonus that came out but isn't paid monthly (under 50 CZK or pay under half the minimum wage). */
  childBonusUnpaid: number
  net: number
  employer: { social: number; health: number; cost: number }
}

const P = PAYROLL_2026

/** Rounds up to whole crowns, ignoring float noise like 2025.0000000000002. */
const ceil = (x: number) => Math.ceil(Number(x.toFixed(6)))
const floor = (x: number) => Math.floor(Number(x.toFixed(6)))

/** Whether this contract pays social and health insurance at this gross. */
export function isInsured(contract: ContractType, gross: number): boolean {
  if (contract === "hpp") return true
  return gross >= P.insuredFrom[contract]
}

/** The monthly credit for `normal` children and `ztpp` children with a ZTP/P card. */
export function childCredit(normal: number, ztpp: number): number {
  const rate = (position: number) => P.credits.children[Math.min(position, P.credits.children.length - 1)]!
  // The family chooses the order; children with a ZTP/P card go last, where the doubled credit is largest.
  let total = 0
  for (let i = 0; i < normal + ztpp; i++) total += rate(i) * (i >= normal ? 2 : 1)
  return total
}

/** Monthly tax before credits: 15 %, 23 % on the part above 3 × average wage. */
export function advanceTax(base: number): number {
  const low = Math.min(base, P.tax.highRateFrom)
  const high = Math.max(0, base - P.tax.highRateFrom)
  return ceil(low * P.tax.rate + high * P.tax.highRate)
}

/** The advance tax base: rounded up to whole hundreds above 100 CZK, to whole crowns up to 100. */
export function advanceTaxBase(gross: number): number {
  return gross > 100 ? Math.ceil(Number((gross / 100).toFixed(6))) * 100 : ceil(gross)
}

export function calculatePayroll(input: PayrollInput): PayrollResult {
  const gross = Math.max(0, input.gross)
  const insured = isInsured(input.contract, gross)

  let social = 0
  let healthTotal = 0
  let healthEmployee = 0
  let healthTopUp = 0
  if (insured && gross > 0) {
    social = ceil(gross * P.social.employee)
    healthTotal = ceil(gross * P.health.total)
    healthEmployee = ceil(healthTotal / 3)
    const exempt = input.stateInsured || input.card !== "none"
    if (!exempt && gross < P.health.minimumBase) {
      healthTopUp = ceil(P.health.total * (P.health.minimumBase - gross))
    }
  }
  const health = healthEmployee + healthTopUp

  const withholding = !input.declaration && gross < P.withholdingBelow[input.contract]
  const credits = { taxpayer: 0, disability: 0, children: 0 }
  let taxBase: number
  let taxBeforeCredits: number
  let tax: number
  let bonus = 0

  if (withholding) {
    taxBase = floor(gross)
    taxBeforeCredits = floor(taxBase * P.tax.rate)
    tax = taxBeforeCredits
  } else {
    taxBase = advanceTaxBase(gross)
    taxBeforeCredits = gross > 0 ? advanceTax(taxBase) : 0
    tax = taxBeforeCredits
    if (input.declaration) {
      const disabilityClaim =
        (input.disability === "degree12" ? P.credits.disability12 : 0) +
        (input.disability === "degree3" ? P.credits.disability3 : 0) +
        (input.card === "ztpp" ? P.credits.ztpp : 0)
      credits.taxpayer = Math.min(tax, P.credits.taxpayer)
      tax -= credits.taxpayer
      credits.disability = Math.min(tax, disabilityClaim)
      tax -= credits.disability
      const childClaim = childCredit(clampCount(input.children), clampCount(input.childrenZtpp))
      credits.children = Math.min(tax, childClaim)
      tax -= credits.children
      bonus = childClaim - credits.children
    }
  }

  const bonusPaid = bonus >= P.childBonus.minimum && gross >= P.childBonus.minimumGross
  const childBonus = bonusPaid ? bonus : 0

  const employerSocial = insured && gross > 0 ? ceil(gross * P.social.employer) : 0
  const employerHealth = healthTotal - healthEmployee

  return {
    gross,
    insured,
    social,
    health,
    healthTopUp,
    taxMode: withholding ? "withholding" : "advance",
    taxBase,
    taxBeforeCredits,
    credits,
    tax,
    childBonus,
    childBonusUnpaid: bonusPaid ? 0 : bonus,
    net: Number((gross - social - health - tax + childBonus).toFixed(2)),
    employer: {
      social: employerSocial,
      health: employerHealth,
      cost: Number((gross + employerSocial + employerHealth).toFixed(2)),
    },
  }
}

function clampCount(n: number): number {
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0
}
