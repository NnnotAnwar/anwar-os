"use client"

import { useId, useState, useSyncExternalStore, type ReactNode } from "react"
import { toast } from "sonner"
import { Toggle } from "@/components/editor-fields"
import { ArrowsLeftRight, Copy } from "@/components/icons"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { formatPrecise } from "../lib/format"
import {
  CATEGORIES,
  convert,
  convertIds,
  EVERYDAY_FROM_US,
  EVERYDAY_TO_US,
  findCategory,
  findUnit,
  formatFeetInches,
  formatRounded,
  needsMolarMass,
  parseFeetInches,
  parseQuantity,
  roundToSigFigs,
  withDecimalComma,
  type Category,
  type CategoryId,
  type EverydayPair,
  type Formatted,
  type Precision,
  type Quantity,
  type Unit,
} from "../lib/units"
import { NumberField, ResultPanel, SectionLabel } from "./fields"

type View = CategoryId | "everyday"
type SigSetting = "auto" | number
type Prefs = {
  view: View
  pairs: Partial<Record<CategoryId, { from: string; to: string }>>
  sig: SigSetting
  scientific: boolean
  comma: boolean
}

const PREFS_KEY = "anwar-os:tools:units:prefs"
const DEFAULT_PREFS: Prefs = { view: "length", pairs: {}, sig: "auto", scientific: false, comma: false }
const SIG_CHOICES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
const VIEWS: { id: View; label: string }[] = [
  { id: "everyday", label: "US ↔ metric" },
  ...CATEGORIES.map((c) => ({ id: c.id, label: c.label })),
]
const MOLAR_PRESETS = [
  { label: "NaCl", value: "58.44" },
  { label: "Glucose", value: "180.16" },
  { label: "NaOH", value: "40.00" },
  { label: "Cholesterol", value: "386.65" },
]

const selectClass =
  "h-10 w-full min-w-0 rounded-lg border border-field-border bg-field px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 max-md:h-11 max-md:text-base pointer-coarse:h-11"
const iconButtonClass =
  "flex size-11 shrink-0 items-center justify-center rounded-lg border border-field-border bg-field text-muted-foreground outline-none hover:text-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:pointer-fine:size-10"

/* ------------------------------------------------------------------ */
/* Remembered choices: localStorage as an external store               */
/* ------------------------------------------------------------------ */

const memory = new Map<string, string>()
const listeners = new Set<() => void>()

function readRaw(): string | null {
  try {
    return localStorage.getItem(PREFS_KEY)
  } catch {
    return memory.get(PREFS_KEY) ?? null
  }
}

function writePrefs(prefs: Prefs) {
  const raw = JSON.stringify(prefs)
  try {
    localStorage.setItem(PREFS_KEY, raw)
  } catch {
    memory.set(PREFS_KEY, raw)
  }
  for (const l of listeners) l()
}

function subscribe(onChange: () => void) {
  listeners.add(onChange)
  window.addEventListener("storage", onChange)
  return () => {
    listeners.delete(onChange)
    window.removeEventListener("storage", onChange)
  }
}

function parsePrefs(raw: string | null): Prefs {
  try {
    const v = raw ? (JSON.parse(raw) as Partial<Prefs>) : {}
    const pairs: Prefs["pairs"] = {}
    for (const c of CATEGORIES) {
      const p = v.pairs?.[c.id]
      if (p && findUnit(c, p.from) && findUnit(c, p.to)) pairs[c.id] = { from: p.from, to: p.to }
    }
    return {
      view: v.view === "everyday" || findCategory(v.view) ? (v.view as View) : DEFAULT_PREFS.view,
      pairs,
      sig: typeof v.sig === "number" && SIG_CHOICES.includes(v.sig) ? v.sig : "auto",
      scientific: v.scientific === true,
      comma: v.comma === true,
    }
  } catch {
    return DEFAULT_PREFS
  }
}

let lastPrefs: { raw: string | null; value: Prefs } | null = null
function readPrefs(): Prefs {
  const raw = readRaw()
  if (!lastPrefs || lastPrefs.raw !== raw) lastPrefs = { raw, value: parsePrefs(raw) }
  return lastPrefs.value
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

/**
 * Auto keeps the input's precision. A temperature offset (+273.15) adds
 * rather than multiplies, so there the decimal places carry over instead of
 * the significant figures, as in "25 °C = 298 K".
 */
function precisionFor(q: Quantity, sig: SigSetting, from: Unit, to: Unit, minSigFigs = 1): Precision {
  if (sig !== "auto") return { sigFigs: sig }
  if (from.offset !== undefined || to.offset !== undefined) return { decimals: q.decimals }
  return { sigFigs: Math.max(minSigFigs, q.sigFigs) }
}

/**
 * Everyday numbers ("70 lb") aren't lab measurements: strict counting would
 * make that 1 significant figure and "30 kg". The US ↔ metric view keeps at
 * least this many on Auto.
 */
const EVERYDAY_MIN_SIG = 3

async function copyText(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(`Copied ${what}`)
  } catch {
    toast.error("Couldn't copy. Select the number and copy it by hand.")
  }
}

/** "mol/L (M)" → symbol "mol/L", detail "(M)": no symbol twice in a row. */
function unitDetail(x: Unit): string {
  if (x.name === x.symbol) return ""
  return x.name.startsWith(`${x.symbol} `) ? x.name.slice(x.symbol.length).trim() : x.name
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`

/** Reads the value field: a plain number, or feet and inches where a length is expected. */
function readInput(text: string, feetInchesOk: boolean): { q: Quantity | null; feetInches: boolean } {
  const q = parseQuantity(text)
  if (q) return { q, feetInches: false }
  if (feetInchesOk) {
    const fi = parseFeetInches(text)
    if (fi) return { q: fi, feetInches: true }
  }
  return { q: null, feetInches: false }
}

/* ------------------------------------------------------------------ */
/* The tool                                                            */
/* ------------------------------------------------------------------ */

export function UnitConverter() {
  const prefs = useSyncExternalStore(subscribe, readPrefs, () => DEFAULT_PREFS)
  const [valueText, setValueText] = useState("1.00")
  const [molarText, setMolarText] = useState("")
  const uid = useId()

  const change = (patch: Partial<Prefs>) => writePrefs({ ...prefs, ...patch })
  const category = prefs.view === "everyday" ? null : (findCategory(prefs.view) ?? CATEGORIES[0])
  const feetInchesOk = prefs.view === "everyday" || prefs.view === "length"
  const { q, feetInches } = readInput(valueText, feetInchesOk)
  const valueError = valueText.trim() && !q ? "Enter a number, like 1,5 or 1.5e-3" : undefined
  // Between the headline and the long list, so they stay near the number they change.
  const options = <Options prefs={prefs} change={change} edge={category ? "y" : "t"} />

  return (
    <div className="grid gap-6">
      <CategoryPicker view={prefs.view} onChange={(view) => change({ view })} />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:items-start">
        <div className="grid min-w-0 content-start gap-4">
          <ValueField
            value={valueText}
            onChange={setValueText}
            error={valueError}
            hint={
              feetInches
                ? `Read as ${formatFeetInches(q?.value ?? 0, q?.decimals ?? 0)}`
                : feetInchesOk
                  ? `Heights work too: 5'10"`
                  : undefined
            }
            unit={category && !feetInches ? findUnit(category, pairFor(prefs, category).from)?.symbol : undefined}
            id={`${uid}-value`}
          />
          {category && (
            <UnitPickers
              category={category}
              prefs={prefs}
              lockedFrom={feetInches ? "in" : undefined}
              onChange={(from, to) => change({ pairs: { ...prefs.pairs, [category.id]: { from, to } } })}
            />
          )}
          {category?.molar && (
            <MolarMassField value={molarText} onChange={setMolarText} />
          )}
        </div>

        <ResultPanel label="Conversion">
          {category ? (
            <CategoryResult
              category={category}
              prefs={prefs}
              q={q}
              feetInches={feetInches}
              molarMass={parseQuantity(molarText)?.value}
              options={options}
            />
          ) : (
            <EverydayResult prefs={prefs} q={q} feetInches={feetInches} options={options} />
          )}
        </ResultPanel>
      </div>
    </div>
  )
}

function pairFor(prefs: Prefs, category: Category) {
  return prefs.pairs[category.id] ?? { from: category.from, to: category.to }
}

function CategoryPicker({ view, onChange }: { view: View; onChange: (view: View) => void }) {
  const id = useId()
  return (
    <div className="min-w-0">
      {/* Phones: one select; 17 chips would push the field off the first screen. */}
      <div className="grid gap-1.5 md:hidden">
        <label htmlFor={id} className="text-sm font-medium">
          Category
        </label>
        <select id={id} value={view} onChange={(e) => onChange(e.target.value as View)} className={selectClass}>
          {VIEWS.map((v) => (
            <option key={v.id} value={v.id}>
              {v.label}
            </option>
          ))}
        </select>
      </div>
      <div className="segmented max-w-full flex-wrap max-md:hidden" role="radiogroup" aria-label="Category">
        {VIEWS.map((v) => (
          <button
            key={v.id}
            type="button"
            role="radio"
            aria-checked={view === v.id}
            onClick={() => onChange(v.id)}
            className={cn(
              "text-small flex h-8 items-center justify-center rounded-lg px-3 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
              view === v.id && "segment-active text-foreground",
            )}
          >
            {v.label}
          </button>
        ))}
      </div>
    </div>
  )
}

/**
 * The number. A decimal keypad on phones has no minus or "e", so two small
 * buttons add them (touch screens only).
 */
function ValueField({
  id,
  value,
  onChange,
  error,
  hint,
  unit,
}: {
  id: string
  value: string
  onChange: (value: string) => void
  error?: string
  hint?: string
  unit?: string
}) {
  const toggleSign = () => {
    const t = value.trim()
    const e = /^(.*[eE])([-+−]?)(\d*)$/.exec(t)
    if (e) onChange(`${e[1]}${e[2] === "-" || e[2] === "−" ? "" : "-"}${e[3]}`)
    else onChange(/^[-−]/.test(t) ? t.slice(1) : `-${t}`)
  }
  const addExponent = () => {
    const t = value.trim()
    if (!/[eE]/.test(t)) onChange(`${t || "1"}e`)
  }
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined
  return (
    <div className="grid content-start gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        Value
      </label>
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <Input
            id={id}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="done"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy}
            className={cn("h-10 tabular md:text-sm", unit && "pr-20")}
          />
          {unit && (
            <span
              aria-hidden
              className="pointer-events-none absolute inset-y-0 right-3 flex max-w-18 items-center truncate text-xs text-muted-foreground"
            >
              {unit}
            </span>
          )}
        </div>
        <button type="button" onClick={toggleSign} aria-label="Change sign" className={cn(iconButtonClass, "pointer-fine:hidden")}>
          ±
        </button>
        <button
          type="button"
          onClick={addExponent}
          aria-label="Times ten to the power (adds e)"
          className={cn(iconButtonClass, "text-xs pointer-fine:hidden")}
        >
          ×10ⁿ
        </button>
      </div>
      {error ? (
        <p id={`${id}-error`} className="text-xs text-destructive">
          {error}
        </p>
      ) : (
        hint && (
          <p id={`${id}-hint`} className="text-xs text-muted-foreground">
            {hint}
          </p>
        )
      )}
    </div>
  )
}

function UnitPickers({
  category,
  prefs,
  lockedFrom,
  onChange,
}: {
  category: Category
  prefs: Prefs
  lockedFrom?: string
  onChange: (from: string, to: string) => void
}) {
  const { from, to } = pairFor(prefs, category)
  const shownFrom = lockedFrom ?? from
  const fromUnit = findUnit(category, shownFrom)
  const toUnit = findUnit(category, to)
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-end gap-2">
      <UnitSelect label="From" category={category} value={shownFrom} onChange={(f) => onChange(f, to)} disabled={!!lockedFrom} />
      <button
        type="button"
        onClick={() => onChange(to, shownFrom)}
        aria-label={`Swap: convert ${toUnit?.symbol} to ${fromUnit?.symbol}`}
        title="Swap units"
        className={iconButtonClass}
      >
        <ArrowsLeftRight className="size-4" />
      </button>
      <UnitSelect label="To" category={category} value={to} onChange={(t) => onChange(shownFrom, t)} />
    </div>
  )
}

function UnitSelect({
  label,
  category,
  value,
  onChange,
  disabled,
}: {
  label: string
  category: Category
  value: string
  onChange: (id: string) => void
  disabled?: boolean
}) {
  const id = useId()
  const molar = category.units.filter((x) => x.group !== "mass")
  const mass = category.units.filter((x) => x.group === "mass")
  const option = (x: Unit) => (
    <option key={x.id} value={x.id}>
      {unitDetail(x) ? `${x.symbol} · ${unitDetail(x)}` : x.symbol}
    </option>
  )
  return (
    <div className="grid min-w-0 gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className={cn(selectClass, "disabled:opacity-60")}>
        {category.molar ? (
          <>
            <optgroup label="Moles">{molar.map(option)}</optgroup>
            <optgroup label="Mass (needs molar mass)">{mass.map(option)}</optgroup>
          </>
        ) : (
          category.units.map(option)
        )}
      </select>
    </div>
  )
}

function MolarMassField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <div className="grid gap-2">
      <NumberField
        label="Molar mass"
        value={value}
        onChange={onChange}
        unit="g/mol"
        hint="Needed between grams and moles."
        error={value.trim() && !(Number(parseQuantity(value)?.value) > 0) ? "Use a number above 0, like 58.44" : undefined}
      />
      <div className="flex flex-wrap gap-2" role="group" aria-label="Common molar masses">
        {MOLAR_PRESETS.map((p) => (
          <button
            key={p.label}
            type="button"
            onClick={() => onChange(p.value)}
            aria-pressed={value === p.value}
            className={cn(
              "flex h-8 items-center rounded-lg border border-field-border px-2.5 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:h-11 pointer-coarse:px-3",
              value === p.value && "border-ring text-foreground",
            )}
          >
            {p.label} <span className="ml-1 tabular">{p.value}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Results                                                             */
/* ------------------------------------------------------------------ */

function CategoryResult({
  category,
  prefs,
  q,
  feetInches,
  molarMass,
  options,
}: {
  category: Category
  prefs: Prefs
  q: Quantity | null
  feetInches: boolean
  molarMass: number | undefined
  options: ReactNode
}) {
  const pair = pairFor(prefs, category)
  const from = findUnit(category, feetInches ? "in" : pair.from) ?? category.units[0]
  const to = findUnit(category, pair.to) ?? category.units[0]
  const missingMolar = needsMolarMass(from, to) && !(molarMass !== undefined && molarMass > 0)
  const result = q ? convert(q.value, from, to, molarMass) : Number.NaN
  const precision = q ? precisionFor(q, prefs.sig, from, to) : null
  const shown = precision ? formatRounded(result, precision, prefs.scientific) : null
  const input = q ? formatRounded(q.value, { sigFigs: q.maxSigFigs }, prefs.scientific) : null
  const unrounded = shown && roundToSigFigs(result, 12) !== shown.value ? formatPrecise(result, 12) : null

  const empty = !q
    ? "Enter a value to convert."
    : missingMolar
      ? "Enter the molar mass to convert between grams and moles."
      : "No finite result for this value."

  return (
    <>
      <div className="grid min-w-0 gap-2">
        <p className="text-sm text-muted-foreground tabular [overflow-wrap:anywhere]">
          {feetInches && q ? formatFeetInches(q.value, q.decimals) : (input?.display ?? "—")} {!feetInches && from.symbol} =
        </p>
        <div className="flex min-w-0 items-start justify-between gap-3">
          <output
            aria-live="polite"
            className={cn(
              "min-w-0 font-medium tracking-tight tabular [overflow-wrap:anywhere]",
              (shown?.display.length ?? 0) > 14 ? "text-2xl" : "text-3xl",
            )}
          >
            {shown ? (
              <>
                {shown.display} <span className="text-lg text-muted-foreground">{to.symbol}</span>
              </>
            ) : (
              <span className="text-base font-normal text-muted-foreground">{empty}</span>
            )}
          </output>
          {shown && (
            <CopyButton
              text={withDecimalComma(shown.copy, prefs.comma)}
              what={`${withDecimalComma(shown.copy, prefs.comma)} ${to.symbol}`}
            />
          )}
        </div>
        {q && shown && (
          <div className="grid gap-0.5 text-xs text-muted-foreground">
            <p>{precisionNote(q, prefs.sig, precision, valueTextOf(q, input))}</p>
            {unrounded && (
              <p className="tabular [overflow-wrap:anywhere]">
                Unrounded: {unrounded} {to.symbol}
              </p>
            )}
          </div>
        )}
      </div>

      {options}
      <AllUnits category={category} prefs={prefs} q={q} from={from} to={to} molarMass={molarMass} />
    </>
  )
}

const valueTextOf = (q: Quantity, input: Formatted | null) => input?.copy ?? String(q.value)

function precisionNote(q: Quantity, sig: SigSetting, precision: Precision | null, typed: string): ReactNode {
  if (sig !== "auto" || !precision) return `Rounded to ${plural(sig === "auto" ? q.sigFigs : sig, "significant figure")}.`
  if ("decimals" in precision) {
    const d = Math.max(0, precision.decimals)
    return `Auto: ${plural(d, "decimal place")}, as typed. A temperature offset adds, so decimal places carry over, not significant figures.`
  }
  if (q.ambiguous) {
    const scientific = q.value.toExponential(q.maxSigFigs - 1).replace("e+", "e")
    return `Auto: ${plural(q.sigFigs, "significant figure")}. Trailing zeros in ${typed} may not count; type ${typed}. or ${scientific} to keep all ${q.maxSigFigs}.`
  }
  return `Auto: ${plural(q.sigFigs, "significant figure")}, as typed.`
}

function AllUnits({
  category,
  prefs,
  q,
  from,
  to,
  molarMass,
}: {
  category: Category
  prefs: Prefs
  q: Quantity | null
  from: Unit
  to: Unit
  molarMass: number | undefined
}) {
  const headingId = useId()
  return (
    <section className="grid gap-2" aria-labelledby={headingId}>
      <SectionLabel id={headingId}>In every unit · tap to copy</SectionLabel>
      <ul className="-mx-2 grid">
        {category.units.map((unit) => {
          const value = q ? convert(q.value, from, unit, molarMass) : Number.NaN
          const shown = q ? formatRounded(value, precisionFor(q, prefs.sig, from, unit), prefs.scientific) : null
          const copy = shown ? withDecimalComma(shown.copy, prefs.comma) : ""
          return (
            <li key={unit.id}>
              <button
                type="button"
                disabled={!shown}
                onClick={() => copyText(copy, `${copy} ${unit.symbol}`)}
                aria-label={shown ? `Copy ${shown.display} ${unit.name}` : `${unit.name}: no value`}
                className={cn(
                  "flex min-h-11 w-full min-w-0 items-baseline justify-between gap-4 rounded-lg px-2 py-2 text-left outline-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-default disabled:hover:bg-transparent md:pointer-fine:min-h-9",
                  unit.id === to.id && "bg-muted/60",
                )}
              >
                <span className="min-w-0 text-sm">
                  <span className={cn(unit.id === to.id && "font-medium")}>{unit.symbol}</span>{" "}
                  <span className="text-xs text-muted-foreground">
                    {[unitDetail(unit), unit.id === from.id && "input"].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <span className="shrink-0 text-right text-sm tabular [overflow-wrap:anywhere] max-sm:max-w-[60%]">
                  {shown ? (
                    shown.display
                  ) : (
                    <span className="text-xs text-muted-foreground">{needsMolarMass(from, unit) ? "needs molar mass" : "—"}</span>
                  )}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function EverydayResult({
  prefs,
  q,
  feetInches,
  options,
}: {
  prefs: Prefs
  q: Quantity | null
  feetInches: boolean
  options: ReactNode
}) {
  if (!q) {
    return (
      <>
        <output aria-live="polite" className="text-base text-muted-foreground">
          Enter a value to see it in US/UK and metric units.
        </output>
        {options}
      </>
    )
  }
  if (feetInches) {
    const pairs: EverydayPair[] = [
      { category: "length", from: "in", to: "cm" },
      { category: "length", from: "in", to: "m" },
    ]
    return (
      <>
        <PairList title={`${formatFeetInches(q.value, q.decimals)} is`} pairs={pairs} prefs={prefs} q={q} hideFrom />
        <p className="text-xs text-muted-foreground">On Auto, at least 3 significant figures here.</p>
        {options}
      </>
    )
  }
  return (
    <>
      <PairList title="From US/UK units" pairs={EVERYDAY_FROM_US} prefs={prefs} q={q} />
      <PairList title="To US/UK units" pairs={EVERYDAY_TO_US} prefs={prefs} q={q} />
      <p className="text-xs text-muted-foreground">
        Tap a row to copy the number. On Auto, at least 3 significant figures here: everyday numbers like 70 aren&apos;t
        lab measurements.
      </p>
      {options}
    </>
  )
}

function PairList({
  title,
  pairs,
  prefs,
  q,
  hideFrom,
}: {
  title: string
  pairs: EverydayPair[]
  prefs: Prefs
  q: Quantity
  hideFrom?: boolean
}) {
  const headingId = useId()
  const input = formatRounded(q.value, { sigFigs: q.maxSigFigs }, prefs.scientific)
  return (
    <section className="grid gap-2" aria-labelledby={headingId}>
      <SectionLabel id={headingId}>{title}</SectionLabel>
      <ul className="-mx-2 grid">
        {pairs.map((p) => {
          const category = findCategory(p.category)!
          const from = findUnit(category, p.from)!
          const to = findUnit(category, p.to)!
          const value = convertIds(p.category, q.value, p.from, p.to)
          const shown = formatRounded(value, precisionFor(q, prefs.sig, from, to, EVERYDAY_MIN_SIG), prefs.scientific)
          const copy = shown ? withDecimalComma(shown.copy, prefs.comma) : ""
          // A length in cm also reads as a height in feet and inches.
          const height = p.from === "cm" && p.to === "in" && value >= 12 ? formatFeetInches(value) : null
          return (
            <li key={`${p.category}-${p.from}-${p.to}`}>
              <button
                type="button"
                disabled={!shown}
                onClick={() => copyText(copy, `${copy} ${to.symbol}`)}
                aria-label={shown ? `${input?.display} ${from.name} is ${shown.display} ${to.name}. Copy` : `${from.name}: no value`}
                className="flex min-h-11 w-full min-w-0 items-baseline justify-between gap-4 rounded-lg px-2 py-2 text-left outline-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-default disabled:hover:bg-transparent md:pointer-fine:min-h-9"
              >
                <span className="min-w-0 text-sm text-muted-foreground tabular [overflow-wrap:anywhere]">
                  {hideFrom ? to.name : `${input?.display} ${from.symbol}`}
                </span>
                <span className="shrink-0 text-right text-sm tabular [overflow-wrap:anywhere] max-sm:max-w-[60%]">
                  {shown ? `${shown.display} ${to.symbol}` : "—"}
                  {height && <span className="block text-xs text-muted-foreground">{height}</span>}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function CopyButton({ text, what }: { text: string; what: string }) {
  return (
    <button
      type="button"
      onClick={() => copyText(text, what)}
      aria-label={`Copy ${what}`}
      title="Copy"
      className="flex size-11 shrink-0 items-center justify-center rounded-lg border border-field-border bg-field text-muted-foreground outline-none hover:text-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:pointer-fine:size-9"
    >
      <Copy className="size-4" />
    </button>
  )
}

function Options({
  prefs,
  change,
  edge,
}: {
  prefs: Prefs
  change: (patch: Partial<Prefs>) => void
  /** Rules above and below between the headline and the list; only above when it closes the panel. */
  edge: "y" | "t"
}) {
  const sigId = useId()
  return (
    <div className={cn("grid gap-4 border-hairline sm:grid-cols-2", edge === "y" ? "border-y py-4" : "border-t pt-4")}>
      <div className="grid gap-1.5">
        <label htmlFor={sigId} className="text-sm font-medium">
          Significant figures
        </label>
        <select
          id={sigId}
          value={String(prefs.sig)}
          onChange={(e) => change({ sig: e.target.value === "auto" ? "auto" : Number(e.target.value) })}
          className={selectClass}
        >
          <option value="auto">Auto (as typed)</option>
          {SIG_CHOICES.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </div>
      <div className="grid gap-1.5">
        <span className="text-sm font-medium" id={`${sigId}-copy`}>
          Copy as
        </span>
        <div className="segmented w-fit" role="radiogroup" aria-labelledby={`${sigId}-copy`}>
          {[
            { comma: false, label: "1.5", aria: "Decimal point, 1.5" },
            { comma: true, label: "1,5", aria: "Decimal comma, 1,5" },
          ].map((o) => (
            <button
              key={o.label}
              type="button"
              role="radio"
              aria-checked={prefs.comma === o.comma}
              aria-label={o.aria}
              onClick={() => change({ comma: o.comma })}
              className={cn(
                "text-small flex h-8 min-w-14 items-center justify-center rounded-lg px-3 text-muted-foreground tabular outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 max-md:min-h-11",
                prefs.comma === o.comma && "segment-active text-foreground",
              )}
            >
              {o.label}
            </button>
          ))}
        </div>
      </div>
      <div className="sm:col-span-2">
        <Toggle
          checked={prefs.scientific}
          onChange={(scientific) => change({ scientific })}
          label="Scientific notation"
          description="1.01 × 10⁵ instead of 101 000; copies as 1.01e5"
        />
      </div>
    </div>
  )
}
