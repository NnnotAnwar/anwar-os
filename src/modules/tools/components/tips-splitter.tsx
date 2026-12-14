"use client"

import { useEffect, useId, useRef, useState, type ComponentProps } from "react"
import { toast } from "sonner"
import { Copy, Plus, X } from "@/components/icons"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { formatNumber, parseNumberInput } from "../lib/format"
import {
  formatAdjust,
  parseCrew,
  parseCuts,
  splitTips,
  tipsSummary,
  type TipsCut,
  type TipsProblem,
  type TipsSplit,
} from "../lib/tips"
import { NumberField, ResultPanel, ResultRow, SectionLabel } from "./fields"

/** The crew's names (never amounts, hours or adjustments), so next shift starts prefilled. */
const CREW_KEY = "anwar-os:tools:tips:crew"
/** The set-aside rows as typed (labels + percents); an empty list is a choice too. */
const CUTS_KEY = "anwar-os:tools:tips:cuts"
const STEPS = [1, 10] as const
type Step = (typeof STEPS)[number]
type Row = { id: number; name: string; hours: string; adjust: string }
type CutRow = { id: number; label: string; percent: string }
type Problem = TipsProblem | "bad-total" | "bad-hours" | "bad-adjust"

const DEFAULT_CUTS = [
  { label: "Kitchen", percent: "10" },
  { label: "Pizza", percent: "10" },
]

/** Label/name · number · remove, shared by the column captions and every row so they line up. */
const ROW_GRID = "grid grid-cols-[minmax(0,1fr)_5.5rem_2.75rem] gap-2 md:grid-cols-[minmax(0,1fr)_5.5rem_2.25rem]"
/** With the ± column: name · hours · ± · remove, a little tighter to fit a 375px phone. */
const ADJUST_GRID =
  "grid grid-cols-[minmax(0,1fr)_4.5rem_5rem_2.75rem] gap-1.5 md:grid-cols-[minmax(0,1fr)_4.5rem_5rem_2.25rem] md:gap-2"

const PROBLEMS: Record<Problem, string> = {
  "no-total": "Enter the shift's tips to see everyone's share.",
  "no-people": "Add at least one person.",
  "missing-hours": "Add hours for everyone, or clear them all for an equal split.",
  "bad-total": "Enter the tips as a number above 0, like 2 400.",
  "bad-hours": "Hours should be a number above 0, like 7,5 or 7.5.",
  "bad-adjust": "Adjustments are Kč more or less, like −500 or +200.",
  "bad-cuts": "Off-the-top percentages should be between 0 and 100.",
  "cuts-over-100": "Off the top adds up to more than 100 %.",
  "adjust-too-big": "An adjustment is bigger than someone's share. Make it smaller.",
}

const blankRows = (ids: number[]): Row[] => ids.map((id) => ({ id, name: "", hours: "", adjust: "" }))

/** A field as typed: empty is "not given", anything else must pass `ok`. */
function readNumber(text: string, ok: (value: number) => boolean): { value: number | null; bad: boolean } {
  if (!text.trim()) return { value: null, bad: false }
  const value = parseNumberInput(text)
  return Number.isFinite(value) && ok(value) ? { value, bad: false } : { value: null, bad: true }
}

function store(key: string, value: unknown | null) {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // No storage (private mode): it just isn't remembered.
  }
}

function saveCrew(rows: Row[]) {
  const names = rows.map((r) => r.name.trim()).filter(Boolean)
  store(CREW_KEY, names.length ? names : null)
}

function saveCuts(rows: CutRow[]) {
  store(
    CUTS_KEY,
    rows.filter((r) => r.label.trim() || r.percent.trim()).map((r) => ({ label: r.label.trim(), percent: r.percent.trim() })),
  )
}

/** A shift that ends after midnight still belongs to the evening it started. */
function shiftDate(): Date {
  return new Date(Date.now() - 5 * 60 * 60 * 1000)
}

async function copySummary(total: number, split: TipsSplit) {
  try {
    await navigator.clipboard.writeText(tipsSummary(total, split, shiftDate()))
    toast.success("Copied for the group chat")
  } catch {
    toast.error("Couldn't copy. Select the amounts and copy them by hand.")
  }
}

const money = (value: number) => formatNumber(value, 2, Number.isInteger(value) ? 0 : 2)

export function TipsSplitter() {
  const uid = useId()
  const [total, setTotal] = useState("")
  const [step, setStep] = useState<Step>(1)
  const [rows, setRows] = useState<Row[]>(() => blankRows([0, 1, 2]))
  const [cutRows, setCutRows] = useState<CutRow[]>(() => DEFAULT_CUTS.map((c, i) => ({ id: 100 + i, ...c })))
  const [adjusting, setAdjusting] = useState(false)
  const nextId = useRef(200)
  const addPerson = useRef<HTMLButtonElement>(null)
  const addCut = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    // Restoring the saved crew and set-asides after hydration; there is nothing to subscribe to.
    let names: string[] = []
    let cuts: { label: string; percent: string }[] | null = null
    try {
      names = parseCrew(localStorage.getItem(CREW_KEY))
      cuts = parseCuts(localStorage.getItem(CUTS_KEY))
    } catch {}
    if (names.length) setRows(names.map((name) => ({ id: nextId.current++, name, hours: "", adjust: "" })))
    if (cuts) setCutRows(cuts.map((c) => ({ id: nextId.current++, ...c })))
  }, [])

  function update(id: number, patch: Partial<Omit<Row, "id">>) {
    const next = rows.map((r) => (r.id === id ? { ...r, ...patch } : r))
    setRows(next)
    if (patch.name !== undefined) saveCrew(next)
  }

  function addRow() {
    const id = nextId.current++
    setRows([...rows, ...blankRows([id])])
    requestAnimationFrame(() => document.getElementById(`${uid}-name-${id}`)?.focus())
  }

  function removeRow(id: number) {
    // The last row is cleared rather than removed, so there's always a row to type into.
    const next = rows.length > 1 ? rows.filter((r) => r.id !== id) : blankRows([nextId.current++])
    setRows(next)
    saveCrew(next)
    addPerson.current?.focus()
  }

  function stopAdjusting() {
    setRows(rows.map((r) => ({ ...r, adjust: "" })))
    setAdjusting(false)
  }

  function updateCut(id: number, patch: Partial<Omit<CutRow, "id">>) {
    const next = cutRows.map((r) => (r.id === id ? { ...r, ...patch } : r))
    setCutRows(next)
    saveCuts(next)
  }

  function addCutRow() {
    const id = nextId.current++
    setCutRows([...cutRows, { id, label: "", percent: "" }])
    requestAnimationFrame(() => document.getElementById(`${uid}-cut-${id}`)?.focus())
  }

  function removeCut(id: number) {
    // Unlike people, the list can be empty: some days nothing comes off the top.
    const next = cutRows.filter((r) => r.id !== id)
    setCutRows(next)
    saveCuts(next)
    addCut.current?.focus()
  }

  const totalValue = parseNumberInput(total)
  const totalBad = total.trim() !== "" && !(Number.isFinite(totalValue) && totalValue > 0)
  const cutsParsed = cutRows.map((row, j) => {
    const { value, bad } = readNumber(row.percent, (v) => v >= 0 && v <= 100)
    // A row without a percent doesn't take anything today.
    return { row, label: row.label.trim() || `Set-aside ${j + 1}`, percent: value, bad }
  })
  const cuts: TipsCut[] = cutsParsed.flatMap(({ label, percent }) => (percent === null ? [] : [{ label, percent }]))
  const cutsTotal = cuts.reduce((a, c) => a + c.percent, 0)
  const parsed = rows.map((row, i) => {
    const hours = readNumber(row.hours, (v) => v > 0)
    const adjust = readNumber(row.adjust, () => true)
    // An unnamed row with hours is "Person 2", matching its placeholder, in the results and the copied text.
    const name = row.name.trim() || (hours.value ? `Person ${i + 1}` : "")
    return { row, name, hours: hours.value, badHours: hours.bad, adjust: adjust.value ?? 0, badAdjust: adjust.bad }
  })
  const result: TipsSplit | Problem = totalBad
    ? "bad-total"
    : cutsParsed.some((c) => c.bad)
      ? "bad-cuts"
      : parsed.some((p) => p.badHours)
        ? "bad-hours"
        : parsed.some((p) => p.badAdjust)
          ? "bad-adjust"
          : splitTips(
              Number.isFinite(totalValue) ? totalValue : 0,
              parsed.map(({ name, hours, adjust }) => ({ name, hours, adjust })),
              step,
              cuts,
            )
  const split = typeof result === "string" ? null : result
  const showAdjust = adjusting || rows.some((r) => r.adjust.trim())
  const grid = showAdjust ? ADJUST_GRID : ROW_GRID

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:items-start">
      <div className="grid min-w-0 content-start gap-6">
        <NumberField
          label="Total tips"
          value={total}
          onChange={setTotal}
          unit="Kč"
          error={totalBad ? "Use a number above 0" : undefined}
        />

        <fieldset className="grid gap-1.5">
          <legend className="mb-1.5 text-sm font-medium">Round shares to</legend>
          <div className="segmented w-fit" role="radiogroup" aria-label="Round shares to">
            {STEPS.map((s) => (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={step === s}
                onClick={() => setStep(s)}
                className={cn(
                  "text-small flex h-8 items-center rounded-lg px-3 text-muted-foreground tabular outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 max-md:min-h-11 max-md:px-4",
                  step === s && "segment-active text-foreground",
                )}
              >
                {s} Kč
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium">Off the top</legend>
          {cutRows.length > 0 && (
            <>
              <div aria-hidden className={cn(ROW_GRID, "text-xs text-muted-foreground")}>
                <span>For</span>
                <span>Percent</span>
              </div>
              <ul className="grid gap-2">
                {cutsParsed.map(({ row, label, bad }, j) => (
                  <li key={row.id} className={cn(ROW_GRID, "items-center")}>
                    <Input
                      id={`${uid}-cut-${row.id}`}
                      value={row.label}
                      onChange={(e) => updateCut(row.id, { label: e.target.value })}
                      placeholder={`Set-aside ${j + 1}`}
                      aria-label={`Set aside for, row ${j + 1}`}
                      autoComplete="off"
                      autoCapitalize="words"
                      spellCheck={false}
                      enterKeyHint="next"
                      className="h-10 md:text-sm"
                    />
                    <SuffixInput
                      suffix="%"
                      value={row.percent}
                      onChange={(e) => updateCut(row.id, { percent: e.target.value })}
                      aria-label={`Percent for ${label}`}
                      aria-invalid={bad || result === "cuts-over-100" ? true : undefined}
                    />
                    <RemoveButton label={`Remove ${label}`} onClick={() => removeCut(row.id)} />
                  </li>
                ))}
              </ul>
            </>
          )}
          <Button ref={addCut} type="button" variant="outline" onClick={addCutRow} className="w-fit max-md:h-11 max-md:px-4">
            <Plus />
            Add set-aside
          </Button>
          <p className="text-xs text-muted-foreground tabular">
            {cuts.length
              ? `${formatNumber(cutsTotal, 2)} % of the total, each rounded to the nearest ${step} Kč. The rest goes to the people below.`
              : "Nothing comes off the top: everything goes to the people below."}
          </p>
        </fieldset>

        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium">People</legend>
          <div aria-hidden className={cn(grid, "text-xs text-muted-foreground")}>
            <span>Name</span>
            <span>Hours</span>
            {showAdjust && <span>± Kč</span>}
          </div>
          <ul className="grid gap-2">
            {parsed.map(({ row, hours, badHours, badAdjust }, i) => {
              const label = row.name.trim() || `person ${i + 1}`
              const missing = result === "missing-hours" && row.name.trim() !== "" && hours === null && !badHours
              return (
                <li key={row.id} className={cn(grid, "items-center")}>
                  <Input
                    id={`${uid}-name-${row.id}`}
                    value={row.name}
                    onChange={(e) => update(row.id, { name: e.target.value })}
                    placeholder={`Person ${i + 1}`}
                    aria-label={`Name, person ${i + 1}`}
                    autoComplete="off"
                    autoCapitalize="words"
                    spellCheck={false}
                    enterKeyHint="next"
                    className="h-10 md:text-sm"
                  />
                  <SuffixInput
                    suffix="h"
                    value={row.hours}
                    onChange={(e) => update(row.id, { hours: e.target.value })}
                    aria-label={`Hours, ${label}`}
                    aria-invalid={badHours || missing ? true : undefined}
                  />
                  {showAdjust && (
                    <Input
                      value={row.adjust}
                      onChange={(e) => update(row.id, { adjust: e.target.value })}
                      placeholder="0"
                      aria-label={`Kč more or less for ${label}`}
                      aria-invalid={badAdjust ? true : undefined}
                      type="text"
                      // Not "decimal": a phone's decimal keypad has no minus key.
                      inputMode="text"
                      autoComplete="off"
                      spellCheck={false}
                      enterKeyHint="next"
                      className="h-10 px-2.5 tabular md:text-sm"
                    />
                  )}
                  <RemoveButton label={`Remove ${label}`} onClick={() => removeRow(row.id)} />
                </li>
              )
            })}
          </ul>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Button ref={addPerson} type="button" variant="outline" onClick={addRow} className="w-fit max-md:h-11 max-md:px-4">
              <Plus />
              Add person
            </Button>
            <button
              type="button"
              onClick={() => (showAdjust ? stopAdjusting() : setAdjusting(true))}
              aria-expanded={showAdjust}
              className="flex min-h-11 items-center rounded-md px-1.5 text-xs text-text-accent outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-7"
            >
              {showAdjust ? "Clear adjustments" : "± Adjust someone's share"}
            </button>
          </div>
          <p className="text-xs text-muted-foreground">
            Shares follow hours. Leave hours empty for everyone to split equally.
            {showAdjust && " ± Kč gives someone exactly that much more (or less, with −) than the others."} Names and
            set-asides are remembered on this device for next shift.
          </p>
        </fieldset>
      </div>

      <ResultPanel label="Split">
        <Headline split={split} />
        {split ? (
          <SplitDetails split={split} total={totalValue} step={step} />
        ) : (
          <ProblemNote problem={result as Problem} />
        )}
      </ResultPanel>
    </div>
  )
}

/** A text input for a number with a small unit inside on the right. */
function SuffixInput({ suffix, className, ...props }: ComponentProps<typeof Input> & { suffix: string }) {
  return (
    <div className="relative">
      <Input
        type="text"
        inputMode="decimal"
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="next"
        className={cn("h-10 pr-7 tabular md:text-sm", className)}
        {...props}
      />
      <span
        aria-hidden
        className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-xs text-muted-foreground"
      >
        {suffix}
      </span>
    </div>
  )
}

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      onClick={onClick}
      aria-label={label}
      className="size-11 text-muted-foreground md:size-9"
    >
      <X />
    </Button>
  )
}

function ProblemNote({ problem }: { problem: Problem }) {
  const quiet = problem === "no-total" || problem === "no-people"
  return <p className={cn("text-sm", quiet ? "text-muted-foreground" : "text-destructive")}>{PROBLEMS[problem]}</p>
}

/** Always mounted, so its live region announces changes; it is the only live part of the results. */
function Headline({ split }: { split: TipsSplit | null }) {
  const equal = split?.mode === "equal"
  const adjusted = split?.shares.some((s) => s.adjust !== 0)
  const value = split ? (equal ? split.each : split.perHour) : null
  const label = `${equal ? "Each" : "Per hour"}${adjusted ? ", before adjustments" : ""}`
  return (
    <div className="min-w-0">
      <SectionLabel>{label}</SectionLabel>
      <p aria-live="polite" aria-atomic className="mt-1 text-2xl font-medium tracking-tight tabular">
        {value === null ? "—" : formatNumber(value, 2)}
        {value !== null && <span className="ml-1 text-base text-muted-foreground">{equal ? "Kč" : "Kč/h"}</span>}
      </p>
    </div>
  )
}

function SplitDetails({ split, total, step }: { split: TipsSplit; total: number; step: Step }) {
  const hours = split.shares.reduce((a, s) => a + (s.hours ?? 0), 0)
  const people = split.shares.length
  return (
    <>
      {split.cuts.length > 0 && (
        <section className="grid gap-2" aria-label="Off the top">
          <SectionLabel>Off the top</SectionLabel>
          <dl className="divide-y border-y">
            {split.cuts.map((cut, j) => (
              <ResultRow
                key={j}
                label={<span className="[overflow-wrap:anywhere] text-foreground">{cut.label}</span>}
                hint={`${formatNumber(cut.percent, 2)} %`}
                value={<span className="text-base font-medium">{money(cut.amount)}</span>}
                unit="Kč"
              />
            ))}
          </dl>
        </section>
      )}
      <section className="grid gap-2" aria-label="People">
        <SectionLabel>
          Split between {people} {people === 1 ? "person" : "people"}
        </SectionLabel>
        <p className="text-sm tabular">
          <span className="font-medium">{money(split.pool)} Kč</span>
          {split.mode === "hours" && <span className="text-muted-foreground"> · {formatNumber(hours, 2)} h</span>}
        </p>
        <dl className="divide-y border-y">
          {split.shares.map((share, i) => {
            const notes = [
              split.mode === "hours" && share.hours !== null && share.perHour !== null
                ? `${formatNumber(share.hours, 2)} h · ${formatNumber(share.perHour, 2)} Kč/h`
                : null,
              share.adjust ? `${formatAdjust(share.adjust)} Kč agreed` : null,
            ].filter(Boolean)
            return (
              <ResultRow
                key={i}
                label={<span className="[overflow-wrap:anywhere] text-foreground">{share.name}</span>}
                hint={notes.length ? notes.join(" · ") : undefined}
                value={<span className="text-base font-medium">{money(share.amount)}</span>}
                unit="Kč"
              />
            )
          })}
        </dl>
        {split.leftover > 0 && (
          <p className="text-sm text-muted-foreground">
            <span className="tabular">{money(split.leftover)} Kč</span> left over:{" "}
            {step === 10 ? "round to 1 Kč or give it to someone." : "give it to someone."}
          </p>
        )}
        {split.mode === "equal" && people > 1 && (
          <p className="text-xs text-muted-foreground">Nobody has hours, so everyone gets the same share.</p>
        )}
      </section>
      <Button type="button" variant="outline" onClick={() => copySummary(total, split)} className="w-full max-md:h-11 sm:w-fit">
        <Copy />
        Copy for the group chat
      </Button>
    </>
  )
}
