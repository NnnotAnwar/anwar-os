"use client"

import { memo, useDeferredValue, useEffect, useId, useMemo, useState, useSyncExternalStore, type ReactNode } from "react"
import { toast } from "sonner"
import { Copy, Loader2Icon, X } from "@/components/icons"
import { Toggle } from "@/components/editor-fields"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  SQL_DEFAULTS,
  SQL_DIALECTS,
  formatterOptions,
  isSqlDialect,
  minifySql,
  parseSqlSettings,
  readFormatError,
  tokenizeSql,
  type FormatError,
  type IndentChoice,
  type KeywordCase,
  type LogicalNewline,
  type SqlDialect,
  type SqlSettings,
  type SqlTokenType,
} from "../lib/sql"
import { ResultPanel, SectionLabel } from "./fields"

const SETTINGS_KEY = "anwar-os:tools:sql-formatter:settings"

const SAMPLE = `-- Best customers this year
with orders_2026 as (select customer_id, sum(total) as revenue, count(*) as orders from orders
where created_at >= '2026-01-01' and status <> 'cancelled' group by customer_id)
select c.id, c.name, o.revenue, o.orders, case when o.revenue > 10000 then 'gold' when o.revenue > 1000 then 'silver' else 'bronze' end as tier
from customers c join orders_2026 o on o.customer_id = c.id
where c.country in ('CZ', 'SK') and c.deleted_at is null order by o.revenue desc limit 20;
update customers set tier = 'gold' where id = 42;`

const KEYWORD_CASES: { value: KeywordCase; label: string; aria?: string }[] = [
  { value: "upper", label: "UPPER", aria: "Uppercase" },
  { value: "lower", label: "lower", aria: "Lowercase" },
  { value: "preserve", label: "As typed" },
]
const INDENTS: { value: IndentChoice; label: string }[] = [
  { value: "2", label: "2 spaces" },
  { value: "4", label: "4 spaces" },
  { value: "tab", label: "Tab" },
]
const LOGICAL: { value: LogicalNewline; label: string }[] = [
  { value: "before", label: "Line start" },
  { value: "after", label: "Line end" },
]
const BLANK_LINES = [0, 1, 2] as const

/* ------------------------------------------------------------------ */
/* Saved settings: localStorage as an external store                   */
/* ------------------------------------------------------------------ */

let memorySettings: string | null = null
const listeners = new Set<() => void>()

function readRaw(): string | null {
  try {
    return localStorage.getItem(SETTINGS_KEY)
  } catch {
    return memorySettings
  }
}

let cache: { raw: string | null; value: SqlSettings } | null = null
function readSettings(): SqlSettings {
  const raw = readRaw()
  if (!cache || cache.raw !== raw) cache = { raw, value: parseSqlSettings(raw) }
  return cache.value
}
const serverSettings = () => SQL_DEFAULTS

function saveSettings(next: SqlSettings) {
  const raw = JSON.stringify(next)
  try {
    localStorage.setItem(SETTINGS_KEY, raw)
  } catch {
    memorySettings = raw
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

/* ------------------------------------------------------------------ */
/* The formatter library (~70 KB gzipped) loads after the page is up   */
/* ------------------------------------------------------------------ */

type FormatFn = (query: string, options: ReturnType<typeof formatterOptions>) => string

let formatterLoading: Promise<FormatFn> | undefined
function loadFormatter(): Promise<FormatFn> {
  formatterLoading ??= import("sql-formatter")
    .then((m) => m.format as FormatFn)
    .catch((error: unknown) => {
      formatterLoading = undefined
      throw error
    })
  return formatterLoading
}

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(`${what} copied`)
  } catch {
    toast.error("Couldn't copy. Select it and copy by hand.")
  }
}

const selectClass =
  "h-10 w-full min-w-0 rounded-lg border border-field-border bg-field px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 max-md:h-11 max-md:text-base pointer-coarse:h-11"

type Output = "formatted" | "minified"
type Result = { formatted: string; error: FormatError | null; source: string }

const EMPTY_RESULT: Result = { formatted: "", error: null, source: "" }

export function SqlFormatter() {
  const id = useId()
  const settings = useSyncExternalStore(subscribe, readSettings, serverSettings)
  const [input, setInput] = useState("")
  const [view, setView] = useState<Output>("formatted")
  const [format, setFormat] = useState<FormatFn | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [result, setResult] = useState<Result>(EMPTY_RESULT)

  const change = (patch: Partial<SqlSettings>) => saveSettings({ ...settings, ...patch })

  useEffect(() => {
    let live = true
    loadFormatter().then(
      (fn) => live && setFormat(() => fn),
      () => live && setLoadFailed(true),
    )
    return () => {
      live = false
    }
  }, [])

  // Live formatting, a moment after typing stops. A query that doesn't parse
  // keeps the last good output on screen with the error next to the input.
  useEffect(() => {
    if (!format) return
    const delay = input.length > 20_000 ? 400 : 180
    const timer = setTimeout(() => {
      if (!input.trim()) {
        setResult(EMPTY_RESULT)
        return
      }
      try {
        setResult({ formatted: format(input, formatterOptions(settings)), error: null, source: input })
      } catch (error) {
        setResult((r) => ({ ...r, error: readFormatError(error), source: input }))
      }
    }, delay)
    return () => clearTimeout(timer)
  }, [format, input, settings])

  const deferredInput = useDeferredValue(input)
  const minified = useMemo(
    () => (view === "minified" ? minifySql(deferredInput, settings.dialect) : ""),
    [view, deferredInput, settings.dialect],
  )

  const hasInput = input.trim() !== ""
  // The error belongs to the text it came from; while a new edit waits for its turn, hide it.
  const error = hasInput && result.source === input ? result.error : null
  const shown = view === "minified" ? minified : hasInput ? result.formatted : ""
  const lineCount = shown ? shown.split("\n").length : 0

  let status: string
  if (!hasInput) status = ""
  else if (view === "minified") status = `Minified: ${shown.length.toLocaleString("en")} characters, down from ${input.length.toLocaleString("en")}`
  else if (loadFailed) status = "Couldn’t load the formatter. Check the connection and reload."
  else if (!format) status = "Loading the formatter…"
  else if (error) status = result.formatted ? "Can’t format this yet. Showing the last result that worked." : "Can’t format this yet."
  else if (result.formatted) status = `Formatted: ${lineCount.toLocaleString("en")} ${lineCount === 1 ? "line" : "lines"}`
  else status = ""

  const dialectLabel = SQL_DIALECTS.find((d) => d.value === settings.dialect)?.label ?? "SQL"

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:grid-rows-[auto_1fr] lg:items-start">
      {/* Input: first on every screen */}
      <div className="grid min-w-0 content-start gap-3">
        <div className="grid gap-1.5">
          <label htmlFor={`${id}-dialect`} className="text-sm font-medium">
            Dialect
          </label>
          <select
            id={`${id}-dialect`}
            value={settings.dialect}
            onChange={(e) => isSqlDialect(e.target.value) && change({ dialect: e.target.value as SqlDialect })}
            className={selectClass}
          >
            {SQL_DIALECTS.map((d) => (
              <option key={d.value} value={d.value}>
                {d.label}
              </option>
            ))}
          </select>
        </div>

        <div className="grid gap-1.5">
          <div className="flex items-end justify-between gap-3">
            <label htmlFor={`${id}-input`} className="text-sm font-medium">
              SQL
            </label>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setInput(SAMPLE)}
                className="max-md:h-11 max-md:px-3.5 max-md:text-sm"
              >
                Sample query
              </Button>
              {input && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setInput("")}
                  className="max-md:h-11 max-md:px-3.5 max-md:text-sm"
                >
                  <X />
                  Clear
                </Button>
              )}
            </div>
          </div>
          <textarea
            id={`${id}-input`}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Paste or type a query…"
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
            className="min-h-48 w-full min-w-0 resize-y rounded-lg border border-field-border bg-field px-3 py-2 font-mono text-sm leading-relaxed outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive max-md:text-base lg:min-h-80 [tab-size:4]"
          />
          {error && <ErrorNote id={`${id}-error`} error={error} source={input} />}
        </div>
      </div>

      {/* Output: right under the input on phones, the right column on desktop */}
      <ResultPanel label="Result" className="min-w-0 gap-4 lg:col-start-2 lg:row-span-2 lg:row-start-1">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="segmented w-fit" role="radiogroup" aria-label="Output">
            <SegmentButton checked={view === "formatted"} onClick={() => setView("formatted")}>
              Formatted
            </SegmentButton>
            <SegmentButton checked={view === "minified"} onClick={() => setView("minified")}>
              Minified
            </SegmentButton>
          </div>
          <Button
            type="button"
            onClick={() => copy(shown, view === "minified" ? "Minified SQL" : "Formatted SQL")}
            disabled={!shown}
            className="max-md:h-11 max-md:px-4 max-md:text-base"
          >
            <Copy />
            Copy
          </Button>
        </div>

        {shown ? (
          <CodeBlock
            code={shown}
            dialect={settings.dialect}
            wrap={settings.wrap}
            label={`${view === "minified" ? "Minified" : "Formatted"} ${dialectLabel}`}
            stale={view === "formatted" && Boolean(error)}
          />
        ) : (
          <div className="grid min-h-32 place-items-center rounded-lg border border-dashed border-field-border p-4 text-center text-sm text-muted-foreground">
            {hasInput && !format && !loadFailed && view === "formatted" ? (
              <span className="inline-flex items-center gap-2">
                <Loader2Icon className="size-4 animate-spin" aria-hidden />
                Loading the formatter…
              </span>
            ) : hasInput && view === "formatted" && error ? (
              "Fix the query to see it formatted."
            ) : (
              "The formatted query appears here."
            )}
          </div>
        )}

        <p
          className={cn("min-h-5 text-xs break-words", error && view === "formatted" ? "text-destructive" : "text-muted-foreground")}
          aria-live="polite"
        >
          {status}
        </p>

        <Toggle
          checked={settings.wrap}
          onChange={(wrap) => change({ wrap })}
          label="Wrap lines"
          description="Off: long lines scroll sideways inside the box"
        />
      </ResultPanel>

      {/* Options: after the result on phones, under the input on desktop */}
      <section className="grid min-w-0 content-start gap-5 lg:col-start-1 lg:row-start-2" aria-labelledby={`${id}-options`}>
        <SectionLabel id={`${id}-options`}>Options</SectionLabel>
        <OptionGroup label="Keyword case" hint="Data types follow; function names stay as typed.">
          {KEYWORD_CASES.map((o) => (
            <SegmentButton
              key={o.value}
              checked={settings.keywordCase === o.value}
              onClick={() => change({ keywordCase: o.value })}
              aria-label={o.aria}
              className="font-mono"
            >
              {o.label}
            </SegmentButton>
          ))}
        </OptionGroup>
        <OptionGroup label="Indent">
          {INDENTS.map((o) => (
            <SegmentButton key={o.value} checked={settings.indent === o.value} onClick={() => change({ indent: o.value })}>
              {o.label}
            </SegmentButton>
          ))}
        </OptionGroup>
        <OptionGroup label="AND / OR go at the" hint="Where a long condition breaks onto a new line.">
          {LOGICAL.map((o) => (
            <SegmentButton
              key={o.value}
              checked={settings.logicalOperatorNewline === o.value}
              onClick={() => change({ logicalOperatorNewline: o.value })}
            >
              {o.label}
            </SegmentButton>
          ))}
        </OptionGroup>
        <OptionGroup label="Blank lines between queries">
          {BLANK_LINES.map((n) => (
            <SegmentButton
              key={n}
              checked={settings.linesBetweenQueries === n}
              onClick={() => change({ linesBetweenQueries: n })}
              className="min-w-10 tabular"
            >
              {n}
            </SegmentButton>
          ))}
        </OptionGroup>
        <p className="text-xs text-muted-foreground">
          Everything runs in your browser; your SQL isn’t sent anywhere. Minify only squeezes the spaces between words:
          strings and comments stay exactly as written.
        </p>
      </section>
    </div>
  )
}

function OptionGroup({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  const id = useId()
  return (
    <div className="grid gap-1.5">
      <span id={id} className="text-sm font-medium">
        {label}
      </span>
      <div className="segmented w-fit max-w-full flex-wrap" role="radiogroup" aria-labelledby={id}>
        {children}
      </div>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}

function SegmentButton({
  checked,
  onClick,
  children,
  className,
  ...props
}: {
  checked: boolean
  onClick: () => void
  children: ReactNode
  className?: string
  "aria-label"?: string
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      onClick={onClick}
      className={cn(
        "text-small flex h-8 items-center justify-center rounded-lg px-3 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 max-md:min-h-11 max-md:min-w-11 max-md:px-3.5",
        checked && "segment-active text-foreground",
        className,
      )}
      {...props}
    >
      {children}
    </button>
  )
}

/** The line the error points at, with a caret under the column. */
function ErrorNote({ id, error, source }: { id: string; error: FormatError; source: string }) {
  const line = error.line ? source.split("\n")[error.line - 1] : undefined
  const column = error.column ?? 1
  return (
    <div id={id} className="grid min-w-0 gap-1.5 text-sm text-destructive">
      <p className="break-words">{error.message}</p>
      {line !== undefined && (
        <pre
          className="max-w-full overflow-x-auto rounded-md bg-error-surface px-2.5 py-1.5 font-mono text-xs leading-relaxed text-foreground [tab-size:4]"
          aria-hidden
        >
          {line.replace(/\t/g, "    ").slice(0, 400) || " "}
          {"\n"}
          <span className="text-destructive">{" ".repeat(Math.max(0, Math.min(column - 1, 400))) + "^"}</span>
        </pre>
      )}
    </div>
  )
}

const TOKEN_CLASS: Partial<Record<SqlTokenType, string>> = {
  keyword: "font-semibold text-text-accent",
  string: "text-amber-700 dark:text-amber-300",
  number: "text-emerald-700 dark:text-emerald-300",
  comment: "italic text-muted-foreground",
  param: "text-fuchsia-700 dark:text-fuchsia-300",
  quoted: "text-sky-700 dark:text-sky-300",
}

/** Beyond this many characters the block shows plain text: thousands of spans make typing laggy. */
const HIGHLIGHT_LIMIT = 150_000

const CodeBlock = memo(function CodeBlock({
  code,
  dialect,
  wrap,
  label,
  stale,
}: {
  code: string
  dialect: SqlDialect
  wrap: boolean
  label: string
  stale: boolean
}) {
  const content = useMemo(() => {
    if (code.length > HIGHLIGHT_LIMIT) return code
    return tokenizeSql(code, dialect).map((t, i) => {
      const cls = TOKEN_CLASS[t.type]
      return cls ? (
        <span key={i} className={cls}>
          {t.text}
        </span>
      ) : (
        t.text
      )
    })
  }, [code, dialect])

  return (
    // Scrolls sideways inside its own box (never the page); focusable so the keyboard can scroll it too.
    <pre
      tabIndex={0}
      aria-label={label}
      className={cn(
        "max-w-full min-w-0 overflow-x-auto rounded-lg border border-field-border bg-field p-3 font-mono text-[13px] leading-relaxed outline-none select-text focus-visible:ring-3 focus-visible:ring-ring/50 sm:text-sm lg:max-h-[75vh] lg:overflow-y-auto [tab-size:4]",
        wrap ? "whitespace-pre-wrap [overflow-wrap:anywhere]" : "whitespace-pre",
        stale && "opacity-60",
      )}
    >
      <code>{content}</code>
    </pre>
  )
})
