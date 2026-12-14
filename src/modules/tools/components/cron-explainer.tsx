"use client"

import { useEffect, useId, useMemo, useState, useSyncExternalStore } from "react"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import {
  analyzeCron,
  COMMON_TIME_ZONES,
  formatRelative,
  formatRun,
  nextRuns,
  type CronField,
  type CronParserLike,
} from "../lib/cron"
import { ResultPanel, SectionLabel } from "./fields"

const SAMPLES = [
  { label: "Every 5 minutes", expression: "*/5 * * * *" },
  { label: "Every hour", expression: "0 * * * *" },
  { label: "Weekdays at 9:00", expression: "0 9 * * 1-5" },
  { label: "Every 15 min, office hours", expression: "*/15 9-17 * * MON-FRI" },
  { label: "Twice a day", expression: "0 8,20 * * *" },
  { label: "Every Sunday 03:15", expression: "15 3 * * 0" },
  { label: "1st of the month, midnight", expression: "0 0 1 * *" },
  { label: "Last day of the month", expression: "0 18 L * *" },
  { label: "Third Friday", expression: "0 12 * * 5#3" },
  { label: "Every 30 seconds", expression: "*/30 * * * * *" },
  { label: "@daily", expression: "@daily" },
]

const CHEAT_SHEET: Array<[string, string]> = [
  ["*", "Any value"],
  ["5", "Exactly 5"],
  ["1-5", "A range, both ends included"],
  ["1,15", "A list"],
  ["*/15", "Every 15th, from the start of the range"],
  ["5/15", "Every 15th, starting at 5"],
  ["MON, JAN", "Names for weekdays and months"],
  ["0 or 7", "Sunday, in day of week"],
  ["L", "Last day of the month (day of month)"],
  ["5L", "Last Friday of the month (day of week)"],
  ["5#3", "Third Friday of the month (day of week)"],
  ["15W", "Weekday nearest the 15th (described, no run times)"],
  ["?", "No specific value, in the day fields"],
]

const MACRO_SHEET = "@yearly, @monthly, @weekly, @daily, @hourly, @reboot"

const selectClass =
  "h-10 w-full min-w-0 rounded-lg border border-field-border bg-field px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 max-md:h-11 max-md:text-base pointer-coarse:h-11"

export function CronExplainer() {
  const id = useId()
  const [text, setText] = useState("0 9 * * 1-5")
  const analysis = useMemo(() => analyzeCron(text), [text])
  const invalid = !analysis.ok && !analysis.empty

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:grid-rows-[auto_1fr] lg:items-start">
      <div className="grid min-w-0 grid-cols-1 content-start gap-3">
        <label htmlFor={`${id}-input`} className="text-sm font-medium">
          Cron expression
        </label>
        <Input
          id={`${id}-input`}
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="*/5 * * * *"
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="done"
          aria-invalid={invalid || undefined}
          aria-describedby={`${id}-status`}
          className="h-12 font-mono text-lg tracking-wide max-md:h-12 md:text-lg"
        />
        <p id={`${id}-status`} className={cn("text-xs break-words", invalid ? "text-destructive" : "text-muted-foreground")}>
          {analysis.ok
            ? analysis.kind === "schedule" && analysis.macro
              ? `${analysis.macro} is short for ${analysis.expression}`
              : analysis.kind === "schedule" && analysis.hasSeconds
                ? "6 fields: second, minute, hour, day of month, month, day of week"
                : analysis.kind === "schedule"
                  ? "5 fields: minute, hour, day of month, month, day of week"
                  : "A shorthand with no schedule"
            : analysis.error}
        </p>

        <div className="grid min-w-0 grid-cols-1 gap-2">
          <span className="text-xs text-muted-foreground" id={`${id}-samples`}>
            Try an example
          </span>
          {/* One swipeable row on phones so the result stays near the input; wraps on wider screens. */}
          <div
            className="flex min-w-0 gap-2 max-md:snap-x max-md:snap-mandatory max-md:overflow-x-auto max-md:overscroll-x-contain max-md:py-1 md:flex-wrap"
            role="group"
            aria-labelledby={`${id}-samples`}
          >
            {SAMPLES.map((sample) => {
              const active = text.trim() === sample.expression
              return (
                <button
                  key={sample.expression}
                  type="button"
                  title={sample.expression}
                  aria-pressed={active}
                  onClick={() => setText(sample.expression)}
                  className={cn(
                    "flex min-h-11 shrink-0 snap-start items-center rounded-lg border px-3 text-xs whitespace-nowrap outline-none transition-colors md:pointer-fine:min-h-8 md:px-2.5",
                    "focus-visible:ring-3 focus-visible:ring-ring/50",
                    active
                      ? "border-ring bg-field text-foreground"
                      : "border-field-border text-muted-foreground hover:bg-field hover:text-foreground",
                  )}
                >
                  {sample.label}
                </button>
              )
            })}
          </div>
        </div>
      </div>

      <ResultPanel label="Explanation" className="min-w-0 grid-cols-1 lg:col-start-2 lg:row-span-2 lg:row-start-1">
        {analysis.ok ? (
          <>
            <div className="grid gap-2">
              <SectionLabel>In plain English</SectionLabel>
              <p className="text-lg font-medium text-balance break-words sm:text-xl" aria-live="polite">
                {analysis.description}
              </p>
            </div>

            {analysis.kind === "schedule" ? (
              <>
                {analysis.dayOrRule && (
                  <DayOrRuleNote fields={analysis.fields} starQuirk={analysis.starQuirk} />
                )}
                <NextRuns expression={analysis.expression} hasSeconds={analysis.hasSeconds} />
                <Breakdown fields={analysis.fields} />
              </>
            ) : (
              <p className="text-sm text-muted-foreground">
                @reboot has no schedule, so there are no run times to list. Some systems also run it when the cron
                service restarts.
              </p>
            )}
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            {analysis.empty ? "The explanation appears as you type." : "Fix the expression to see what it means."}
          </p>
        )}
      </ResultPanel>

      <section className="grid min-w-0 content-start gap-3" aria-labelledby={`${id}-syntax`}>
        <SectionLabel id={`${id}-syntax`}>Syntax</SectionLabel>
        <p className="font-mono text-xs text-muted-foreground">
          [second] minute hour day-of-month month day-of-week
        </p>
        <dl className="grid grid-cols-[minmax(0,6rem)_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-sm">
          {CHEAT_SHEET.map(([token, meaning]) => (
            <div key={token} className="contents">
              <dt className="font-mono text-foreground">{token}</dt>
              <dd className="text-muted-foreground">{meaning}</dd>
            </div>
          ))}
        </dl>
        <p className="text-xs text-muted-foreground">
          Shorthands: <span className="font-mono">{MACRO_SHEET}</span>.
        </p>
      </section>
    </div>
  )
}

function DayOrRuleNote({ fields, starQuirk }: { fields: CronField[]; starQuirk: boolean }) {
  const dom = fields.find((f) => f.key === "dayOfMonth")!
  const dow = fields.find((f) => f.key === "dayOfWeek")!
  return (
    <div className="grid gap-1 rounded-lg border border-field-border bg-field px-3 py-2.5 text-sm break-words">
      <p>
        <span className="font-medium">Either day matches.</span> Day of month (<code className="font-mono">{dom.raw}</code>)
        and day of week (<code className="font-mono">{dow.raw}</code>) are both set, so cron runs when <em>either</em>{" "}
        one matches, not only when both do.
      </p>
      {starQuirk && (
        <p className="text-xs text-muted-foreground">
          Vixie cron and cronie are an exception: when one of the two starts with *, they require both to match.
          The run times below follow the either rule.
        </p>
      )}
    </div>
  )
}

function Breakdown({ fields }: { fields: CronField[] }) {
  return (
    <section className="grid min-w-0 gap-3" aria-label="Field by field">
      <SectionLabel>Field by field</SectionLabel>
      <ol className="divide-y border-y">
        {fields.map((f) => (
          <li key={f.key} className="grid grid-cols-[minmax(0,5.5rem)_minmax(0,1fr)] gap-x-3 py-2.5 sm:grid-cols-[minmax(0,7rem)_minmax(0,1fr)]">
            <code className="font-mono text-base break-all text-text-accent">{f.raw}</code>
            <div className="grid min-w-0 gap-0.5 break-words">
              <p className="text-sm">
                <span className="text-muted-foreground">{f.label}</span>
                <span className="ml-1.5 text-xs text-muted-foreground tabular">
                  ({f.min}–{f.key === "dayOfWeek" ? "6, 7 = Sun" : f.max})
                </span>
              </p>
              <p className="text-sm">{f.meaning}</p>
              {f.values && !f.any && f.values.length > 1 && (
                <p className="text-xs text-muted-foreground tabular">{valueList(f)}</p>
              )}
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}

const SHORT_MONTHS = ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
const SHORT_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

function valueList(f: CronField): string {
  const label = (v: number) => (f.key === "month" ? SHORT_MONTHS[v] : f.key === "dayOfWeek" ? SHORT_DAYS[v] : String(v))
  const values = f.values ?? []
  const shown = values.length > 16 ? [...values.slice(0, 12).map(label), "…", label(values.at(-1)!)] : values.map(label)
  return `Matches ${shown.join(", ")}`
}

// A once-a-second clock that only exists in the browser: the server snapshot is
// null, so nothing time-based is rendered on the server (no hydration mismatch).
let clock = 0
function subscribeClock(onChange: () => void) {
  clock = Date.now()
  const timer = setInterval(() => {
    clock = Date.now()
    onChange()
  }, 1000)
  return () => clearInterval(timer)
}
const readClock = () => clock || (clock = Date.now())
const serverNull = () => null

const noSubscribe = () => () => {}
const browserTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"

function NextRuns({ expression, hasSeconds }: { expression: string; hasSeconds: boolean }) {
  const id = useId()
  const now = useSyncExternalStore(subscribeClock, readClock, serverNull)
  const localZone = useSyncExternalStore(noSubscribe, browserTimeZone, serverNull)
  const [zone, setZone] = useState("")
  const timeZone = zone || localZone
  const [parser, setParser] = useState<CronParserLike | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)

  // cron-parser brings luxon (~70 KB): load it after the description is on screen.
  useEffect(() => {
    let live = true
    import("cron-parser")
      .then((mod) => {
        if (live) setParser(() => mod.CronExpressionParser)
      })
      .catch(() => {
        if (live) setLoadFailed(true)
      })
    return () => {
      live = false
    }
  }, [])

  // Without seconds every run falls on a whole minute, so recomputing once a
  // minute is exact; the relative times still tick every second.
  const anchor = now === null ? null : hasSeconds ? now : Math.floor(now / 60_000) * 60_000
  const result = useMemo(
    () => (parser && anchor !== null && timeZone ? nextRuns(parser, expression, { now: new Date(anchor), timeZone }) : null),
    [parser, anchor, timeZone, expression],
  )
  const rows = useMemo(
    () => (result?.ok && timeZone ? result.runs.map((run) => ({ run, parts: formatRun(run, timeZone, hasSeconds) })) : []),
    [result, timeZone, hasSeconds],
  )
  const mixedOffsets = new Set(rows.map((r) => r.parts.offset)).size > 1

  const zones = COMMON_TIME_ZONES.filter((z) => z !== localZone)

  return (
    <section className="grid min-w-0 gap-3" aria-labelledby={`${id}-heading`}>
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <SectionLabel id={`${id}-heading`}>Next 10 runs</SectionLabel>
        <div className="grid w-full gap-1 sm:w-60">
          <label htmlFor={`${id}-zone`} className="text-xs text-muted-foreground">
            Time zone
          </label>
          <select id={`${id}-zone`} value={zone} onChange={(e) => setZone(e.target.value)} className={selectClass}>
            <option value="">{localZone ? `Your time zone (${localZone})` : "Your time zone"}</option>
            {zones.map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </select>
        </div>
      </div>

      {loadFailed ? (
        <p className="text-sm text-destructive">Couldn’t load the run time calculator. Check the connection and reload.</p>
      ) : result === null ? (
        <p className="text-sm text-muted-foreground" role="status">
          Working out the run times…
        </p>
      ) : !result.ok ? (
        <p className="text-sm text-muted-foreground">{result.error}</p>
      ) : (
        <>
          <ol className="divide-y border-y text-sm">
            {rows.map(({ run, parts }) => (
              <li key={run.getTime()} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-2">
                <span className="text-meta w-9 text-muted-foreground">{parts.weekday}</span>
                <span className="tabular">{parts.date}</span>
                <span className="font-mono font-medium tabular">{parts.time}</span>
                {mixedOffsets && <span className="text-xs text-muted-foreground tabular">{parts.offset}</span>}
                <span className="ml-auto text-xs text-muted-foreground tabular">
                  {now === null ? "" : formatRelative(now, run)}
                </span>
              </li>
            ))}
          </ol>
          <p className="text-xs break-words text-muted-foreground">
            Times in {timeZone}
            {!mixedOffsets && rows[0] ? ` (${rows[0].parts.offset})` : ", across a daylight saving change"}. Cron uses
            the server’s time zone, often UTC.
          </p>
        </>
      )}
    </section>
  )
}
