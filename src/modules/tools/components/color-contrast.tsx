"use client"

import { useId, useState, useSyncExternalStore } from "react"
import { toast } from "sonner"
import { ArrowsLeftRight, CircleCheckIcon, Copy, OctagonXIcon, Star } from "@/components/icons"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import {
  composite,
  contrastRatio,
  CRITERIA,
  FORMAT_LABELS,
  formatColor,
  formatRatio,
  parseColor,
  suggestFix,
  toHex,
  verdict,
  WHITE,
  type Fix,
  type FormatKey,
  type ParsedColor,
  type Rgba,
} from "../lib/contrast"
import { ResultPanel, SectionLabel } from "./fields"

type Pair = { fg: string; bg: string }
type Side = keyof Pair

/** The site's accent (indigo 600) on white. */
const DEFAULT_PAIR: Pair = { fg: "#4f46e5", bg: "#ffffff" }
const STORAGE_KEY = "tools.color-contrast.v1"
const FORMAT_ORDER: FormatKey[] = ["hex", "rgb", "hsl", "hwb", "oklch", "oklab"]

/*
 * The last pair lives in localStorage, read as an external store so the server
 * HTML (defaults) and the first client render agree. Private mode falls back to
 * memory for the visit.
 */
let memory: string | null = null
const listeners = new Set<() => void>()

function readRaw(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY)
  } catch {
    return memory
  }
}

function writePair(pair: Pair) {
  const raw = JSON.stringify(pair)
  try {
    localStorage.setItem(STORAGE_KEY, raw)
  } catch {
    memory = raw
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

let cache: { raw: string | null; pair: Pair | null } | null = null
function readPair(): Pair | null {
  const raw = readRaw()
  if (cache && cache.raw === raw) return cache.pair
  let pair: Pair | null = null
  try {
    const v = raw ? (JSON.parse(raw) as Partial<Pair>) : null
    if (v && typeof v.fg === "string" && typeof v.bg === "string" && parseColor(v.fg) && parseColor(v.bg)) {
      pair = { fg: v.fg, bg: v.bg }
    }
  } catch {
    pair = null
  }
  cache = { raw, pair }
  return pair
}
const serverPair = () => null

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(`${what} copied`)
  } catch {
    toast.error("Couldn't copy. Select it and copy by hand.")
  }
}

const pctText = (alpha: number) => `${Math.round(alpha * 100)}%`

export function ColorContrast() {
  const stored = useSyncExternalStore(subscribe, readPair, serverPair)
  const pair = stored ?? DEFAULT_PAIR
  // What's typed but not (yet) a colour stays here, so the last good pair keeps showing results.
  const [drafts, setDrafts] = useState<Partial<Pair>>({})

  const fgParsed = parseColor(pair.fg)!
  const bgParsed = parseColor(pair.bg)!
  // A see-through background has nothing behind it but the page; assume white.
  const bg = bgParsed.color.alpha < 1 ? composite(bgParsed.color, WHITE) : bgParsed.color
  const fg = fgParsed.color
  const effectiveFg = fg.alpha < 1 ? composite(fg, bg) : fg
  const ratio = contrastRatio(effectiveFg, bg)
  // A few hundred gamut mappings: well under a millisecond, no need to memoise.
  const fixes = { aa: suggestFix(fg, bg, 4.5), aaa: suggestFix(fg, bg, 7) }

  function type(side: Side, text: string) {
    setDrafts((d) => ({ ...d, [side]: text }))
    if (parseColor(text)) writePair({ ...pair, [side]: text.trim() })
  }

  function pick(side: Side, hex: string) {
    // The picker knows no alpha; keep the one the colour already had.
    const alpha = (side === "fg" ? fg : bgParsed.color).alpha
    const parsed = parseColor(hex)
    const next = parsed && alpha < 1 ? toHex({ ...parsed.color, alpha }) : hex
    setDrafts((d) => ({ ...d, [side]: undefined }))
    writePair({ ...pair, [side]: next })
  }

  function swap() {
    setDrafts({})
    writePair({ fg: pair.bg, bg: pair.fg })
  }

  function applyFix(color: Rgba) {
    setDrafts((d) => ({ ...d, fg: undefined }))
    writePair({ ...pair, fg: toHex(color) })
    toast.success(`Text color set to ${toHex(color)}`)
  }

  function reset() {
    setDrafts({})
    writePair(DEFAULT_PAIR)
  }

  const fgCss = toHex(fg)
  const bgCss = toHex(bg)

  return (
    <div className="grid gap-6">
      <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:items-start">
        <div className="grid min-w-0 content-start gap-3">
          <ColorField
            label="Text color"
            text={drafts.fg ?? pair.fg}
            parsed={fgParsed}
            invalid={drafts.fg !== undefined && !parseColor(drafts.fg)}
            onType={(t) => type("fg", t)}
            onPick={(hex) => pick("fg", hex)}
            note={
              fg.alpha < 1
                ? `${pctText(fg.alpha)} opaque: contrast uses it blended over the background, ${toHex(effectiveFg)}.`
                : undefined
            }
          />
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={swap}
              className="max-md:h-11 max-md:flex-1 max-md:text-base"
            >
              <ArrowsLeftRight className="rotate-90" />
              Swap colors
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={reset}
              className="text-muted-foreground max-md:h-11 max-md:text-base"
            >
              Reset
            </Button>
          </div>
          <ColorField
            label="Background"
            text={drafts.bg ?? pair.bg}
            parsed={bgParsed}
            invalid={drafts.bg !== undefined && !parseColor(drafts.bg)}
            onType={(t) => type("bg", t)}
            onPick={(hex) => pick("bg", hex)}
            note={
              bgParsed.color.alpha < 1
                ? `${pctText(bgParsed.color.alpha)} opaque: checked as if over white, ${toHex(bg)}.`
                : undefined
            }
          />
          <p className="text-xs text-muted-foreground">
            Any CSS color: hex, rgb(), hsl(), hwb(), oklch(), oklab() or a name. Checked in your browser; the last pair
            is remembered on this device only.
          </p>
        </div>

        <ResultPanel label="Contrast">
          <div className="grid gap-1" aria-live="polite" aria-atomic="true">
            <SectionLabel>Contrast ratio</SectionLabel>
            <p className="tabular text-5xl font-semibold tracking-tight">
              {formatRatio(ratio)}
              <span className="ml-1 text-2xl font-normal text-muted-foreground">:1</span>
            </p>
            <p className="text-sm text-muted-foreground">{verdict(ratio)}</p>
          </div>

          <ul className="divide-y border-y" aria-label="WCAG 2 results">
            {CRITERIA.map((c) => {
              const pass = ratio >= c.min
              return (
                <li key={c.key} className="flex items-center justify-between gap-3 py-2">
                  <span className="min-w-0 text-sm">
                    {c.label} <span className="tabular text-muted-foreground">{c.min}:1</span>
                    <span className="block text-xs text-muted-foreground">{c.detail}</span>
                  </span>
                  <Badge pass={pass} />
                </li>
              )
            })}
          </ul>

          <Preview fg={fgCss} bg={bgCss} />

          <section className="grid gap-2" aria-labelledby="cc-fix">
            <SectionLabel id="cc-fix">Suggest a fix</SectionLabel>
            <p className="text-xs text-muted-foreground">
              The nearest text color that passes, changing only lightness (OKLCH), keeping hue and chroma where sRGB
              allows.
            </p>
            <ul className="divide-y border-y">
              <FixRow label="AA" min={4.5} fix={fixes.aa} onApply={applyFix} />
              <FixRow label="AAA" min={7} fix={fixes.aaa} onApply={applyFix} />
            </ul>
          </section>
        </ResultPanel>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <Conversions title="Text color" color={fg} />
        <Conversions title="Background" color={bgParsed.color} />
      </div>
    </div>
  )
}

function ColorField({
  label,
  text,
  parsed,
  invalid,
  onType,
  onPick,
  note,
}: {
  label: string
  text: string
  parsed: ParsedColor
  invalid: boolean
  onType: (text: string) => void
  onPick: (hex: string) => void
  note?: string
}) {
  const id = useId()
  const hex6 = toHex({ ...parsed.color, alpha: 1 })
  const describedBy = [invalid && `${id}-error`, (note || parsed.mapped) && `${id}-note`].filter(Boolean).join(" ") || undefined
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <div className="flex gap-2">
        <input
          type="color"
          value={hex6}
          onChange={(e) => onPick(e.target.value)}
          aria-label={`${label} picker`}
          className="size-11 shrink-0 cursor-pointer appearance-none rounded-lg border border-field-border bg-field p-1 md:size-10 [&::-moz-color-swatch]:rounded-md [&::-moz-color-swatch]:border-0 [&::-webkit-color-swatch]:rounded-md [&::-webkit-color-swatch]:border-0 [&::-webkit-color-swatch-wrapper]:p-0"
        />
        <Input
          id={id}
          type="text"
          value={text}
          onChange={(e) => onType(e.target.value)}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="done"
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          className="h-10 font-mono max-md:h-11 max-md:text-base md:text-sm"
        />
      </div>
      {invalid && (
        <p id={`${id}-error`} className="text-xs text-destructive">
          Not a color yet. Showing results for {hex6}.
        </p>
      )}
      {(note || parsed.mapped) && (
        <p id={`${id}-note`} className="text-xs text-muted-foreground">
          {parsed.mapped && "Outside sRGB: mapped to the nearest color a screen can show. "}
          {note}
        </p>
      )}
    </div>
  )
}

function Badge({ pass }: { pass: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium",
        pass
          ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
          : "bg-destructive/10 text-destructive",
      )}
    >
      {pass ? <CircleCheckIcon className="size-3.5" aria-hidden /> : <OctagonXIcon className="size-3.5" aria-hidden />}
      {pass ? "Pass" : "Fail"}
    </span>
  )
}

/** A sample in the chosen colours. The text colour keeps its alpha; the browser blends it like the maths does. */
function Preview({ fg, bg }: { fg: string; bg: string }) {
  return (
    <section className="grid gap-2" aria-labelledby="cc-preview">
      <SectionLabel id="cc-preview">Preview</SectionLabel>
      <div
        className="grid gap-3 rounded-xl border border-black/10 p-4 [overflow-wrap:anywhere] sm:p-5 dark:border-white/10"
        style={{ backgroundColor: bg, color: fg }}
      >
        <p className="text-base leading-relaxed">
          Normal text at 16px. The quick brown fox jumps over the lazy dog, 0123456789.
        </p>
        <p className="text-2xl leading-tight font-bold">Large bold text</p>
        <div className="flex flex-wrap items-center gap-3" aria-hidden>
          <span
            className="inline-flex h-10 items-center rounded-lg px-4 text-sm font-medium"
            style={{ backgroundColor: fg, color: bg }}
          >
            Button
          </span>
          <span
            className="inline-flex h-10 items-center rounded-lg border-2 px-4 text-sm font-medium"
            style={{ borderColor: fg }}
          >
            Outline
          </span>
          <Star className="size-7" />
        </div>
      </div>
    </section>
  )
}

function FixRow({ label, min, fix, onApply }: { label: string; min: number; fix: Fix; onApply: (c: Rgba) => void }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
      <span className="w-12 shrink-0 text-sm font-medium">
        {label} <span className="block text-xs font-normal text-muted-foreground tabular">{min}:1</span>
      </span>
      {fix.kind === "passes" && <span className="text-sm text-muted-foreground">Already passes.</span>}
      {fix.kind === "unreachable" && (
        <span className="min-w-0 flex-1 text-sm text-muted-foreground">
          No lightness reaches it on this background. Change the background instead.
        </span>
      )}
      {fix.kind === "fix" && (
        <>
          <span
            aria-hidden
            className="size-8 shrink-0 rounded-md border border-black/10 dark:border-white/10"
            style={{ backgroundColor: toHex(fix.color) }}
          />
          <span className="min-w-0 flex-1 text-sm">
            <span className="font-mono">{toHex(fix.color)}</span>{" "}
            <span className="tabular text-muted-foreground">{formatRatio(fix.ratio)}:1</span>
            <span className="block text-xs text-muted-foreground tabular">
              {fix.direction === "darker" ? "Darker" : "Lighter"}, L {Math.round(fix.fromL * 1000) / 10}% →{" "}
              {Math.round(fix.toL * 1000) / 10}%{fix.madeOpaque ? ", made opaque" : ""}
            </span>
          </span>
          <Button
            type="button"
            variant="outline"
            onClick={() => onApply(fix.color)}
            aria-label={`Apply ${label} fix, ${toHex(fix.color)}`}
            className="shrink-0 max-md:h-11 max-md:px-4 max-md:text-base"
          >
            Apply
          </Button>
        </>
      )}
    </li>
  )
}

function Conversions({ title, color }: { title: string; color: Rgba }) {
  const formats = formatColor(color)
  return (
    <section className="grid content-start gap-3 glass rounded-xl p-4 sm:p-6" aria-label={`${title} formats`}>
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className="size-6 shrink-0 rounded-md border border-black/10 dark:border-white/10"
          style={{ backgroundColor: formats.hex }}
        />
        <h2 className="text-base font-medium">{title}</h2>
      </div>
      <dl className="divide-y border-y">
        {FORMAT_ORDER.map((key) => (
          <div key={key} className="flex items-center gap-2 py-1">
            <dt className="w-14 shrink-0 text-xs text-muted-foreground">{FORMAT_LABELS[key]}</dt>
            <dd className="min-w-0 flex-1 font-mono text-sm [overflow-wrap:anywhere] select-all">{formats[key]}</dd>
            <dd className="shrink-0">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => copy(formats[key], `${title} ${FORMAT_LABELS[key]}`)}
                aria-label={`Copy ${title.toLowerCase()} as ${FORMAT_LABELS[key]}`}
                className="size-11 text-muted-foreground md:size-9"
              >
                <Copy />
              </Button>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
