"use client"

import { useId, useState, type ReactNode } from "react"
import { Minus, Plus } from "@/components/icons"
import { Toggle } from "@/components/editor-fields"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  PAYROLL_2026 as P,
  calculatePayroll,
  type ContractType,
  type DisabilityCard,
  type DisabilityPension,
  type PayrollResult,
} from "../lib/czech-payroll"
import { formatNumber, parseNumberInput } from "../lib/format"
import { NumberField, ResultPanel, ResultRow, SectionLabel } from "./fields"

const CONTRACTS: { value: ContractType; label: string; explainer: string }[] = [
  {
    value: "hpp",
    label: "Employment",
    explainer: "HPP (pracovní poměr): a regular employment contract, full or part time.",
  },
  {
    value: "dpp",
    label: "DPP",
    explainer: `Agreement to complete a job: up to ${P.dppHoursPerYear} hours a year per employer.`,
  },
  {
    value: "dpc",
    label: "DPČ",
    explainer: "Agreement to perform work: up to half of full-time hours on average.",
  },
]

const MAX_CHILDREN = 10

const selectClass =
  "h-10 w-full min-w-0 rounded-lg border border-field-border bg-field px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 max-md:h-11 max-md:text-base"

const czk = (value: number) => formatNumber(value, 2)
const minus = (value: number) => (value > 0 ? `−${czk(value)}` : "0")
const plus = (value: number) => (value > 0 ? `+${czk(value)}` : "0")

export function NetSalaryCalculator() {
  const uid = useId()
  const [contract, setContract] = useState<ContractType>("hpp")
  const [grossText, setGrossText] = useState("50000")
  const [declaration, setDeclaration] = useState(true)
  const [children, setChildren] = useState(0)
  const [childrenZtpp, setChildrenZtpp] = useState(0)
  const [disability, setDisability] = useState<DisabilityPension>("none")
  const [card, setCard] = useState<DisabilityCard>("none")
  const [stateInsured, setStateInsured] = useState(false)

  const gross = parseNumberInput(grossText)
  const empty = grossText.trim() === ""
  const valid = Number.isFinite(gross) && gross > 0
  const result = valid
    ? calculatePayroll({
        contract,
        gross,
        declaration,
        children: declaration ? children : 0,
        childrenZtpp: declaration ? childrenZtpp : 0,
        disability,
        card,
        stateInsured,
      })
    : null
  const selected = CONTRACTS.find((c) => c.value === contract)!

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:items-start">
      <div className="grid content-start gap-5">
        <fieldset className="grid gap-1.5">
          <legend className="mb-1.5 text-sm font-medium">Contract type</legend>
          <div
            className="segmented grid w-full grid-cols-3"
            role="radiogroup"
            aria-label="Contract type"
            aria-describedby={`${uid}-contract`}
          >
            {CONTRACTS.map((c) => (
              <button
                key={c.value}
                type="button"
                role="radio"
                aria-checked={contract === c.value}
                onClick={() => setContract(c.value)}
                className={cn(
                  "text-small flex h-8 items-center justify-center rounded-lg px-2 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 max-md:min-h-11",
                  contract === c.value && "segment-active text-foreground",
                )}
              >
                {c.label}
              </button>
            ))}
          </div>
          <p id={`${uid}-contract`} className="text-xs text-muted-foreground">
            {selected.explainer}
          </p>
        </fieldset>

        <NumberField
          label="Gross monthly pay"
          value={grossText}
          onChange={setGrossText}
          unit="CZK"
          range={{ min: 0, max: 200_000, step: 500 }}
          error={!empty && !valid ? "Use a number above 0, like 45 000" : undefined}
          hint={`Before tax, from this employer. The 2026 average wage is ${czk(P.averageWage)} CZK, the minimum wage ${czk(P.minimumWage)} CZK.`}
        />

        <div className="grid gap-4">
          <Toggle
            checked={declaration}
            onChange={setDeclaration}
            label="I signed the tax declaration (prohlášení)"
            description="It gives you the monthly tax credits. You can sign it with one employer only."
          />

          {declaration && (
            <fieldset className="grid gap-3">
              <legend className="mb-1 text-sm font-medium">Children you claim</legend>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                <CountField label="Children" value={children} onChange={setChildren} />
                <CountField label="With a ZTP/P card" value={childrenZtpp} onChange={setChildrenZtpp} />
              </div>
            </fieldset>
          )}

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
            <SelectField
              label="Disability pension"
              value={disability}
              onChange={(v) => setDisability(v as DisabilityPension)}
              options={[
                ["none", "None"],
                ["degree12", "1st or 2nd degree"],
                ["degree3", "3rd degree"],
              ]}
            />
            <SelectField
              label="Disability card"
              value={card}
              onChange={(v) => setCard(v as DisabilityCard)}
              options={[
                ["none", "None"],
                ["ztp", "ZTP"],
                ["ztpp", "ZTP/P"],
              ]}
            />
          </div>

          <Toggle
            checked={stateInsured}
            onChange={setStateInsured}
            label="The state pays my health insurance (student, pensioner, parental leave)"
            description={`Then there's no top-up to the minimum health insurance.${contract === "hpp" ? "" : " Most DPP and DPČ workers are students, so this is usually on."} There's no student tax credit in 2026; it returns in 2027.`}
          />
        </div>
      </div>

      <ResultPanel label="Net pay">
        <Headline result={result} />
        {result ? (
          <Breakdown result={result} contract={contract} declaration={declaration} />
        ) : (
          <p className={cn("text-sm", empty ? "text-muted-foreground" : "text-destructive")}>
            {empty ? "Enter your gross monthly pay to see what you take home." : "Enter the gross pay as a number above 0."}
          </p>
        )}
        <HowItWorks />
      </ResultPanel>
    </div>
  )
}

/** Always mounted, so its live region announces changes; it is the only live part of the results. */
function Headline({ result }: { result: PayrollResult | null }) {
  const share = result && result.gross > 0 ? (result.net / result.gross) * 100 : null
  return (
    <div className="min-w-0">
      <SectionLabel>Net pay a month</SectionLabel>
      <p aria-live="polite" aria-atomic className="mt-1 text-4xl font-medium tracking-tight tabular">
        {result ? czk(result.net) : "—"}
        {result && <span className="ml-1.5 text-base text-muted-foreground">CZK</span>}
      </p>
      {share !== null && (
        <p className="mt-1 text-sm text-muted-foreground tabular">{formatNumber(share, 1)} % of gross</p>
      )}
    </div>
  )
}

function Breakdown({
  result: r,
  contract,
  declaration,
}: {
  result: PayrollResult
  contract: ContractType
  declaration: boolean
}) {
  const creditsApplied = r.credits.taxpayer + r.credits.disability + r.credits.children
  const creditParts = [
    r.credits.taxpayer > 0 && `taxpayer ${czk(r.credits.taxpayer)}`,
    r.credits.disability > 0 && `disability ${czk(r.credits.disability)}`,
    r.credits.children > 0 && `children ${czk(r.credits.children)}`,
  ].filter(Boolean)
  const uninsuredHint =
    contract === "hpp"
      ? undefined
      : `Not insured below ${czk(P.insuredFrom[contract])} CZK a month on a ${contract === "dpp" ? "DPP" : "DPČ"}`
  const withholding = r.taxMode === "withholding"

  return (
    <>
      <div className="grid gap-2">
        <SectionLabel>Your payslip</SectionLabel>
        <dl className="divide-y border-y">
          <ResultRow label="Gross pay" value={czk(r.gross)} unit="CZK" />
          <ResultRow
            label="Social insurance"
            hint={r.insured ? `${formatNumber(P.social.employee * 100, 1)} %` : uninsuredHint}
            value={minus(r.social)}
            unit="CZK"
          />
          <ResultRow
            label="Health insurance"
            hint={
              !r.insured
                ? uninsuredHint
                : r.healthTopUp > 0
                  ? `4.5 % + ${czk(r.healthTopUp)} top-up to the ${czk(P.health.minimumBase)} CZK minimum`
                  : "4.5 %"
            }
            value={minus(r.health)}
            unit="CZK"
          />
          {withholding ? (
            <ResultRow
              label="Withholding tax"
              hint={`15 % of ${czk(r.taxBase)}, final tax`}
              value={minus(r.tax)}
              unit="CZK"
            />
          ) : (
            <>
              <ResultRow
                label="Income tax before credits"
                hint={
                  r.taxBase > P.tax.highRateFrom
                    ? `15 % of ${czk(r.taxBase)}, 23 % above ${czk(P.tax.highRateFrom)}`
                    : `15 % of ${czk(r.taxBase)}`
                }
                value={minus(r.taxBeforeCredits)}
                unit="CZK"
              />
              {declaration && (
                <ResultRow
                  label="Tax credits applied"
                  hint={creditParts.length ? creditParts.join(" · ") : undefined}
                  value={plus(creditsApplied)}
                  unit="CZK"
                />
              )}
            </>
          )}
          {r.childBonus > 0 && <ResultRow label="Child bonus" hint="Paid on top of your pay" value={plus(r.childBonus)} unit="CZK" />}
          <ResultRow
            label={<span className="font-medium text-foreground">Net pay</span>}
            value={<span className="text-base font-medium">{czk(r.net)}</span>}
            unit="CZK"
          />
        </dl>
        {!withholding && r.tax > 0 && (
          <p className="text-xs text-muted-foreground tabular">
            Income tax withheld: {czk(r.tax)} CZK{!declaration && " (no credits without the declaration)"}.
          </p>
        )}
        {r.childBonusUnpaid > 0 && (
          <p className="text-xs text-muted-foreground tabular">
            {czk(r.childBonusUnpaid)} CZK of child bonus isn&apos;t paid monthly (it has to be at least{" "}
            {P.childBonus.minimum} CZK, from pay of at least {czk(P.childBonus.minimumGross)} CZK). You can claim it in
            the yearly tax return.
          </p>
        )}
      </div>

      <div className="grid gap-2">
        <SectionLabel>What your employer pays</SectionLabel>
        <dl className="divide-y border-y">
          <ResultRow label="Gross pay" value={czk(r.gross)} unit="CZK" />
          <ResultRow
            label="Social insurance"
            hint={r.insured ? `${formatNumber(P.social.employer * 100, 1)} %` : undefined}
            value={plus(r.employer.social)}
            unit="CZK"
          />
          <ResultRow label="Health insurance" hint={r.insured ? "9 %" : undefined} value={plus(r.employer.health)} unit="CZK" />
          <ResultRow
            label={<span className="font-medium text-foreground">Total cost</span>}
            value={<span className="text-base font-medium">{czk(r.employer.cost)}</span>}
            unit="CZK"
          />
        </dl>
      </div>
    </>
  )
}

function HowItWorks() {
  const items: ReactNode[] = [
    `Insurance from gross pay: social ${formatNumber(P.social.employee * 100, 1)} % (employer ${formatNumber(P.social.employer * 100, 1)} %), health 4.5 % (employer 9 %). Below the ${czk(P.minimumWage)} CZK minimum wage you top health insurance up to it, unless the state insures you or you hold a ZTP or ZTP/P card.`,
    `A DPP is insured from ${czk(P.insuredFrom.dpp)} CZK a month, a DPČ from ${czk(P.insuredFrom.dpc)} CZK. Below that, without the declaration, a final 15 % withholding tax applies instead.`,
    `Income tax 15 %, 23 % on the part of the monthly base above ${czk(P.tax.highRateFrom)} CZK. The base is gross pay rounded up to whole hundreds.`,
    `Monthly credits: taxpayer ${czk(P.credits.taxpayer)}; disability ${P.credits.disability12} (1st/2nd degree) or ${P.credits.disability3} (3rd); ZTP/P ${czk(P.credits.ztpp)}; children ${P.credits.children.map(czk).join(" / ")} for the 1st / 2nd / 3rd and further, doubled with a ZTP/P card. Child credit beyond the tax is paid as a bonus.`,
    `Social insurance stops for the year once pay reaches ${czk(P.maxSocialBaseYear)} CZK; not counted here.`,
    "From 2027 the DPP withholding tax is abolished and the student credit returns.",
  ]
  return (
    <div className="grid gap-2">
      <SectionLabel>How it&apos;s calculated</SectionLabel>
      <ul className="grid list-disc gap-1.5 pl-4 text-xs text-muted-foreground tabular">
        {items.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">
        One month from one employer with {P.year} figures. An estimate, not tax advice; the yearly tax settlement can
        change the result.
      </p>
    </div>
  )
}

function CountField({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
  const id = useId()
  const set = (next: number) => onChange(Math.min(MAX_CHILDREN, Math.max(0, next)))
  return (
    <div className="grid content-start gap-1.5">
      <span id={id} className="text-sm text-muted-foreground">
        {label}
      </span>
      <div role="group" aria-labelledby={id} className="flex items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="icon"
          onClick={() => set(value - 1)}
          disabled={value <= 0}
          aria-label={`Fewer: ${label.toLowerCase()}`}
          className="size-11 md:size-9"
        >
          <Minus />
        </Button>
        <output aria-live="off" className="w-8 text-center text-base font-medium tabular">
          {value}
        </output>
        <Button
          type="button"
          variant="outline"
          size="icon"
          onClick={() => set(value + 1)}
          disabled={value >= MAX_CHILDREN}
          aria-label={`More: ${label.toLowerCase()}`}
          className="size-11 md:size-9"
        >
          <Plus />
        </Button>
      </div>
    </div>
  )
}

function SelectField({
  label,
  value,
  onChange,
  options,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  options: [string, string][]
}) {
  const id = useId()
  return (
    <div className="grid content-start gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={selectClass}>
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </div>
  )
}
