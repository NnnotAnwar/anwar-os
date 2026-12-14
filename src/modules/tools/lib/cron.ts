/**
 * Cron expression helpers for the cron explainer: validation with field-level
 * messages, a plain-words breakdown of each field, and the glue around
 * cronstrue (description) and cron-parser (next run times).
 *
 * cron-parser (with luxon) is heavy, so this module never imports it: callers
 * load it on demand and pass the parser in to `nextRuns`.
 */
import cronstrue from "cronstrue"

export type FieldKey = "second" | "minute" | "hour" | "dayOfMonth" | "month" | "dayOfWeek"

type FieldSpec = {
  key: FieldKey
  label: string
  min: number
  max: number
  /** Singular and plural nouns used in the breakdown ("minute", "minutes"). */
  noun: [string, string]
  /** Accepted names, indexed by value (months start at 1, weekdays at 0). */
  names?: readonly string[]
}

const MONTH_NAMES = ["", "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
const MONTH_ABBR = ["", "JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"]
const DAY_ABBR = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"]
const ORDINALS = ["", "first", "second", "third", "fourth", "fifth"]

export const FIELD_SPECS: Record<FieldKey, FieldSpec> = {
  second: { key: "second", label: "Second", min: 0, max: 59, noun: ["second", "seconds"] },
  minute: { key: "minute", label: "Minute", min: 0, max: 59, noun: ["minute", "minutes"] },
  hour: { key: "hour", label: "Hour", min: 0, max: 23, noun: ["hour", "hours"] },
  dayOfMonth: { key: "dayOfMonth", label: "Day of month", min: 1, max: 31, noun: ["day", "days"] },
  month: { key: "month", label: "Month", min: 1, max: 12, noun: ["month", "months"], names: MONTH_ABBR },
  // 7 is Sunday too, as in most crons.
  dayOfWeek: { key: "dayOfWeek", label: "Day of week", min: 0, max: 7, noun: ["day", "days"], names: DAY_ABBR },
}

const FIVE: FieldKey[] = ["minute", "hour", "dayOfMonth", "month", "dayOfWeek"]
const SIX: FieldKey[] = ["second", ...FIVE]

/** Shorthands and the five-field schedule they stand for. `@reboot` has none. */
export const MACROS: Record<string, string | null> = {
  "@yearly": "0 0 1 1 *",
  "@annually": "0 0 1 1 *",
  "@monthly": "0 0 1 * *",
  "@weekly": "0 0 * * 0",
  "@daily": "0 0 * * *",
  "@midnight": "0 0 * * *",
  "@hourly": "0 * * * *",
  "@reboot": null,
}

type Item =
  | { kind: "all"; step?: number; question?: boolean }
  | { kind: "value"; value: number; step?: number }
  | { kind: "range"; from: number; to: number; step?: number }
  | { kind: "last" }
  | { kind: "lastOffset"; offset: number }
  | { kind: "nearestWeekday"; day: number }
  | { kind: "lastWeekday" }
  | { kind: "lastOf"; day: number }
  | { kind: "nth"; day: number; nth: number }

export type CronField = {
  key: FieldKey
  label: string
  raw: string
  /** What the field means in words, e.g. "every 15 minutes, starting at minute 0". */
  meaning: string
  /** The values it matches (weekday 7 folded into 0), or null for L / W / # forms. */
  values: number[] | null
  /** True for `*` and `?` without a step: the field doesn't narrow anything. */
  any: boolean
  min: number
  max: number
}

export type CronAnalysis =
  | { ok: false; empty?: boolean; error: string; field?: FieldKey }
  | { ok: true; kind: "reboot"; input: string; description: string }
  | {
      ok: true
      kind: "schedule"
      input: string
      /** The expression handed to the libraries: macros expanded, spaces normalised. */
      expression: string
      macro?: string
      hasSeconds: boolean
      fields: CronField[]
      description: string
      /** Both day of month and day of week are restricted, so cron runs when either matches. */
      dayOrRule: boolean
      /** One of those two starts with `*` (like `*\/2`): Vixie cron and cronie then require both to match. */
      starQuirk: boolean
    }

class FieldError extends Error {}

function parseNumber(text: string, spec: FieldSpec): number {
  if (/^\d+$/.test(text)) return Number(text)
  if (spec.names) {
    const index = spec.names.indexOf(text.toUpperCase())
    if (index > 0 || (index === 0 && spec.key === "dayOfWeek")) return index
  }
  if (/^[a-z]+$/i.test(text)) {
    const hint = spec.key === "month" ? " Use 1–12 or JAN–DEC." : spec.key === "dayOfWeek" ? " Use 0–7 or SUN–SAT." : ""
    throw new FieldError(`“${text}” isn’t a valid ${spec.label.toLowerCase()}.${hint}`)
  }
  throw new FieldError(`“${text}” isn’t a number.`)
}

function inRange(value: number, spec: FieldSpec, text: string): number {
  if (value < spec.min || value > spec.max) {
    throw new FieldError(`${text} is out of range: ${spec.label.toLowerCase()} goes from ${spec.min} to ${spec.max}.`)
  }
  return value
}

function parseStep(text: string): number {
  if (!/^\d+$/.test(text)) throw new FieldError(`The step “/${text}” must be a whole number.`)
  const step = Number(text)
  if (step < 1) throw new FieldError("A step of 0 never moves; use 1 or more.")
  return step
}

function parseItem(part: string, spec: FieldSpec): Item {
  if (part === "") throw new FieldError("There’s an empty item in the list (two commas in a row?).")
  const upper = part.toUpperCase()
  const isDom = spec.key === "dayOfMonth"
  const isDow = spec.key === "dayOfWeek"

  if (isDom) {
    if (upper === "L") return { kind: "last" }
    if (upper === "LW") return { kind: "lastWeekday" }
    const offset = /^L-(\d+)$/.exec(upper)
    if (offset) {
      const n = Number(offset[1])
      if (n < 1 || n > 30) throw new FieldError(`L-${offset[1]}: the offset must be 1–30 days.`)
      return { kind: "lastOffset", offset: n }
    }
    const weekday = /^(\d+)W$/.exec(upper)
    if (weekday) return { kind: "nearestWeekday", day: inRange(Number(weekday[1]), spec, part) }
  }
  if (isDow) {
    const last = /^(\w+)L$/.exec(upper)
    if (last && upper !== "L") return { kind: "lastOf", day: inRange(parseNumber(last[1], spec), spec, part) % 7 }
    if (upper === "L") throw new FieldError("A lone L in day of week is ambiguous; write 5L for the last Friday, or use L in day of month.")
    const nth = /^(\w+)#(\d+)$/.exec(upper)
    if (nth) {
      const n = Number(nth[2])
      if (n < 1 || n > 5) throw new FieldError(`${part}: the week number after # must be 1–5.`)
      return { kind: "nth", day: inRange(parseNumber(nth[1], spec), spec, part) % 7, nth: n }
    }
  }
  if (/#|^L|^\d+[LW]$/.test(upper)) {
    const hint = isDom
      ? "In day of month use L, LW, L-3 or 15W; # belongs in day of week."
      : isDow
        ? "In day of week use 5L or 5#3; W belongs in day of month."
        : "L, W and # only work in the day fields."
    throw new FieldError(`“${part}” isn’t valid here. ${hint}`)
  }

  const slash = part.split("/")
  if (slash.length > 2) throw new FieldError(`“${part}” has more than one /.`)
  const [base, stepText] = slash
  const step = stepText === undefined ? undefined : parseStep(stepText)

  if (base === "*" || base === "?") {
    if (base === "?" && !isDom && !isDow) throw new FieldError("? only works in the day of month and day of week fields.")
    return { kind: "all", step, question: base === "?" }
  }
  const dash = base.split("-")
  if (dash.length === 2) {
    const from = inRange(parseNumber(dash[0], spec), spec, dash[0])
    const to = inRange(parseNumber(dash[1], spec), spec, dash[1])
    if (from > to) throw new FieldError(`The range ${base} runs backwards; start with the smaller value.`)
    return { kind: "range", from, to, step }
  }
  if (dash.length > 2) throw new FieldError(`“${base}” isn’t a valid range.`)
  return { kind: "value", value: inRange(parseNumber(base, spec), spec, base), step }
}

function itemValues(item: Item, spec: FieldSpec): number[] | null {
  const span = (from: number, to: number, step = 1) => {
    const out: number[] = []
    for (let v = from; v <= to; v += step) out.push(v)
    return out
  }
  switch (item.kind) {
    case "all":
      return span(spec.min, spec.key === "dayOfWeek" ? 6 : spec.max, item.step)
    case "value":
      return item.step ? span(item.value, spec.max, item.step) : [item.value]
    case "range":
      return span(item.from, item.to, item.step)
    default:
      return null
  }
}

function unitName(spec: FieldSpec, value: number): string {
  if (spec.key === "month") return MONTH_NAMES[value]
  if (spec.key === "dayOfWeek") return DAY_NAMES[value]
  return String(value)
}

function plural(spec: FieldSpec, n: number) {
  return n === 1 ? spec.noun[0] : spec.noun[1]
}

function single(spec: FieldSpec, value: number): string {
  if (spec.key === "month" || spec.key === "dayOfWeek") return unitName(spec, value)
  return `${spec.noun[0]} ${value}`
}

function describeItem(item: Item, spec: FieldSpec): string {
  const named = spec.key === "month" || spec.key === "dayOfWeek"
  switch (item.kind) {
    case "all": {
      if (!item.step) return item.question ? `any ${spec.noun[0]} (no specific value)` : `every ${spec.noun[0]}`
      return `every ${item.step === 1 ? "" : `${item.step} `}${plural(spec, item.step)}, starting at ${single(spec, spec.min)}`
    }
    case "value":
      if (!item.step) return single(spec, item.value)
      return `every ${item.step} ${plural(spec, item.step)}, starting at ${single(spec, item.value)}`
    case "range": {
      const range = named
        ? `${unitName(spec, item.from)} through ${unitName(spec, item.to)}`
        : `${spec.noun[1]} ${item.from} through ${item.to}`
      return item.step ? `every ${item.step} ${plural(spec, item.step)} within ${range}` : range
    }
    case "last":
      return "the last day of the month"
    case "lastOffset":
      return `${item.offset} ${item.offset === 1 ? "day" : "days"} before the last day of the month`
    case "nearestWeekday":
      return `the weekday (Mon–Fri) nearest day ${item.day}`
    case "lastWeekday":
      return "the last weekday (Mon–Fri) of the month"
    case "lastOf":
      return `the last ${DAY_NAMES[item.day]} of the month`
    case "nth":
      return `the ${ORDINALS[item.nth]} ${DAY_NAMES[item.day]} of the month`
  }
}

function joinWords(parts: string[]): string {
  if (parts.length <= 1) return parts.join("")
  return `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`
}

/** Parses one field into its meaning and matched values. Throws a FieldError with a readable message. */
function parseField(raw: string, spec: FieldSpec): CronField {
  const items = raw.split(",").map((part) => parseItem(part, spec))
  if (items.length > 1 && items.some((item) => item.kind === "nth")) {
    throw new FieldError("# can’t be combined with other values in a list.")
  }
  let values: number[] | null = []
  for (const item of items) {
    const v = itemValues(item, spec)
    if (v === null) {
      values = null
      break
    }
    values.push(...v)
  }
  if (values) {
    // Weekday 7 is Sunday (0).
    values = [...new Set(values.map((v) => (spec.key === "dayOfWeek" ? v % 7 : v)))].sort((a, b) => a - b)
  }

  // Several plain values read better as one list: "minutes 0, 15 and 30".
  const plain = items.every((item) => item.kind === "value" && !item.step)
  let meaning: string
  if (plain && items.length > 1) {
    const vs = items.map((item) => (item as { value: number }).value)
    meaning =
      spec.key === "month" || spec.key === "dayOfWeek"
        ? joinWords(vs.map((v) => unitName(spec, v)))
        : `${spec.noun[1]} ${joinWords(vs.map(String))}`
  } else {
    meaning = joinWords(items.map((item) => describeItem(item, spec)))
  }
  const any = items.length === 1 && items[0].kind === "all" && !items[0].step
  return {
    key: spec.key,
    label: spec.label,
    raw,
    meaning: meaning.charAt(0).toUpperCase() + meaning.slice(1),
    values,
    any,
    min: spec.min,
    max: spec.max,
  }
}

function describe(expression: string): string {
  try {
    return cronstrue.toString(expression, {
      use24HourTimeFormat: true,
      throwExceptionOnParseError: true,
      dayOfWeekStartIndexZero: true,
    })
  } catch (error) {
    throw new FieldError(String(error instanceof Error ? error.message : error).replace(/^Error:\s*/, ""))
  }
}

/** Validates and explains a cron expression. Never throws. */
export function analyzeCron(raw: string): CronAnalysis {
  const input = raw.trim().replace(/\s+/g, " ")
  if (!input) return { ok: false, empty: true, error: "Type a cron expression, or pick an example." }

  let expression = input
  let macro: string | undefined
  if (input.startsWith("@")) {
    const key = input.toLowerCase()
    if (!(key in MACROS)) {
      return { ok: false, error: `Unknown shorthand “${input}”. Try ${Object.keys(MACROS).join(", ")}.` }
    }
    const expanded = MACROS[key]
    if (expanded === null) {
      return { ok: true, kind: "reboot", input: key, description: "Runs once, when the cron daemon starts (usually at boot)." }
    }
    macro = key
    expression = expanded
  }

  const parts = expression.split(" ")
  if (parts.length < 5) {
    return {
      ok: false,
      error: `Cron needs 5 fields (minute, hour, day of month, month, day of week); this has ${parts.length}.`,
    }
  }
  if (parts.length > 6) {
    return {
      ok: false,
      error: `This has ${parts.length} fields. Use 5, or 6 with seconds first; a year field isn’t supported.`,
    }
  }
  const keys = parts.length === 6 ? SIX : FIVE
  const fields: CronField[] = []
  for (let i = 0; i < keys.length; i++) {
    const spec = FIELD_SPECS[keys[i]]
    try {
      fields.push(parseField(parts[i], spec))
    } catch (error) {
      if (error instanceof FieldError) return { ok: false, field: spec.key, error: `${spec.label}: ${error.message}` }
      throw error
    }
  }

  let description: string
  try {
    description = describe(expression)
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }

  const dom = fields.find((f) => f.key === "dayOfMonth")!
  const dow = fields.find((f) => f.key === "dayOfWeek")!
  return {
    ok: true,
    kind: "schedule",
    input,
    expression,
    macro,
    hasSeconds: keys.length === 6,
    fields,
    description,
    dayOrRule: !dom.any && !dow.any,
    starQuirk: !dom.any && !dow.any && (dom.raw.startsWith("*") || dow.raw.startsWith("*")),
  }
}

/** The slice of cron-parser's API used here, so tests can pass the real module and the app can lazy-load it. */
export type CronParserLike = {
  parse(
    expression: string,
    options?: { currentDate?: Date; tz?: string },
  ): { take(limit: number): Array<{ toDate(): Date }> }
}

export type NextRunsResult = { ok: true; runs: Date[] } | { ok: false; error: string }

/**
 * The next `count` run times strictly after `now`, in `timeZone`. Returns an
 * error (never throws) for forms cron-parser can't schedule, such as W.
 */
export function nextRuns(
  parser: CronParserLike,
  expression: string,
  { now, timeZone, count = 10 }: { now: Date; timeZone: string; count?: number },
): NextRunsResult {
  const fields = expression.trim().split(/\s+/)
  const dom = fields.at(-3) ?? ""
  if (/W|L-/i.test(dom)) {
    return { ok: false, error: "Next run times can’t be calculated for W or L-n in day of month, but the description above is right." }
  }
  if (!isValidTimeZone(timeZone)) return { ok: false, error: `Unknown time zone “${timeZone}”.` }
  try {
    const runs = parser
      .parse(expression, { currentDate: now, tz: timeZone })
      .take(count)
      .map((d) => d.toDate())
    if (runs.length === 0) return { ok: false, error: "This schedule never runs." }
    return { ok: true, runs }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (/explicit day of month/i.test(message)) {
      return { ok: false, error: "This schedule never runs: that day doesn’t exist in the chosen month." }
    }
    if (/loop limit|time span/i.test(message)) {
      return { ok: false, error: "This schedule never runs (or too rarely to find)." }
    }
    return { ok: false, error: `Next run times can’t be calculated: ${message}` }
  }
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone })
    return true
  } catch {
    return false
  }
}

/** "in 3 h 12 min", "in 45 s", "in 2 d 4 h". Minutes round to the nearest. */
export function formatRelative(from: Date | number, to: Date | number): string {
  const ms = Number(to) - Number(from)
  const seconds = Math.round(ms / 1000)
  if (seconds <= 0) return "now"
  if (seconds < 60) return `in ${seconds} s`
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `in ${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `in ${hours} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`
  const days = Math.floor(hours / 24)
  return `in ${days} d${hours % 24 ? ` ${hours % 24} h` : ""}`
}

export type RunParts = { weekday: string; date: string; time: string; offset: string }

/** Weekday, date, 24-hour time and UTC offset of a moment in a time zone. */
export function formatRun(date: Date, timeZone: string, withSeconds = false): RunParts {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: withSeconds ? "2-digit" : undefined,
    hourCycle: "h23",
    timeZoneName: "shortOffset",
  }).formatToParts(date)
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? ""
  return {
    weekday: get("weekday"),
    date: `${get("day")} ${get("month")} ${get("year")}`,
    time: [get("hour"), get("minute"), withSeconds ? get("second") : undefined].filter(Boolean).join(":"),
    // Engines differ ("GMT", "GMT+0"); show "UTC", "UTC+1", "UTC-5".
    offset: get("timeZoneName").replace("−", "-").replace(/^GMT(?:[+-]0)?$/, "UTC").replace(/^GMT/, "UTC"),
  }
}

/** A few zones offered next to the browser's own. */
export const COMMON_TIME_ZONES = [
  "UTC",
  "Europe/Prague",
  "Europe/London",
  "America/New_York",
  "America/Chicago",
  "America/Los_Angeles",
  "Asia/Almaty",
  "Asia/Kolkata",
  "Asia/Tokyo",
  "Australia/Sydney",
] as const
