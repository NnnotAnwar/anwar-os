"use client"

import { useDeferredValue, useEffect, useId, useRef, useState, type ReactNode } from "react"
import { toast } from "sonner"
import { Copy, Eye, EyeSlash, Refresh } from "@/components/icons"
import { Toggle } from "@/components/editor-fields"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { formatNumber, parseNumberInput } from "../lib/format"
import {
  CHARSETS,
  CHARSET_KEYS,
  PASSWORD_LENGTH,
  SEPARATORS,
  WORD_COUNT,
  generateMany,
  generatePassphrase,
  generatePassword,
  passphraseEntropy,
  passwordEntropy,
  passwordPools,
  rateEntropy,
  type CharsetKey,
  type EntropyRating,
  type Separator,
} from "../lib/passwords"
import { SCORE_LABELS, loadStrengthCheck, type Strength, type StrengthCheck } from "../lib/strength"
import { NumberField, ResultPanel, ResultRow, SectionLabel } from "./fields"

type Mode = "password" | "passphrase"

type Settings = {
  mode: Mode
  length: string
  sets: Record<CharsetKey, boolean>
  avoidLookAlikes: boolean
  words: string
  separator: Separator
  capitalize: boolean
  addNumber: boolean
}

/** One round of results and the settings they were made with. */
type Batch = { mode: Mode; items: string[]; bits: number; basis: string }

const COUNT = 5

const DEFAULTS: Settings = {
  mode: "password",
  length: "20",
  sets: { lower: true, upper: true, digits: true, symbols: true },
  avoidLookAlikes: false,
  words: "5",
  separator: "-",
  capitalize: true,
  addNumber: true,
}

const MODES: { value: Mode; label: string }[] = [
  { value: "password", label: "Password" },
  { value: "passphrase", label: "Passphrase" },
]

const SET_LABELS: Record<CharsetKey, { label: string; sample: string }> = {
  lower: { label: "Lowercase", sample: "a–z" },
  upper: { label: "Uppercase", sample: "A–Z" },
  digits: { label: "Digits", sample: "0–9" },
  symbols: { label: "Symbols", sample: CHARSETS.symbols.slice(0, 8) + "…" },
}

const SEPARATOR_LABELS: Record<Separator, { text: string; aria: string }> = {
  "-": { text: "-", aria: "Hyphen" },
  " ": { text: "Space", aria: "Space" },
  ".": { text: ".", aria: "Dot" },
  _: { text: "_", aria: "Underscore" },
  digit: { text: "0–9", aria: "Random digit" },
}

const EFF_URL = "https://www.eff.org/dice"
const LICENSE_URL = "https://creativecommons.org/licenses/by/3.0/"

/** The wordlist (≈ 60 kB) is fetched the first time a passphrase is asked for. */
let wordlistLoading: Promise<readonly string[]> | undefined
function loadWordlist(): Promise<readonly string[]> {
  wordlistLoading ??= import("../lib/eff-wordlist")
    .then((m) => m.EFF_LARGE_WORDLIST)
    .catch((error: unknown) => {
      wordlistLoading = undefined
      throw error
    })
  return wordlistLoading
}

const readInt = (text: string, range: { min: number; max: number }) => {
  const value = parseNumberInput(text)
  return Number.isInteger(value) && value >= range.min && value <= range.max ? value : null
}

/** A fresh batch for these settings, or null when a field is mid-edit or the wordlist isn't here yet. */
function makeBatch(s: Settings, wordlist: readonly string[] | null): Batch | null {
  if (s.mode === "password") {
    const length = readInt(s.length, PASSWORD_LENGTH)
    if (length === null) return null
    const options = { length, sets: s.sets, avoidLookAlikes: s.avoidLookAlikes }
    const pool = passwordPools(options).join("").length
    return {
      mode: "password",
      items: generateMany(COUNT, () => generatePassword(options)),
      bits: passwordEntropy(options),
      basis: `${length} characters from ${pool}`,
    }
  }
  const words = readInt(s.words, WORD_COUNT)
  if (words === null || !wordlist) return null
  const options = { words, separator: s.separator, capitalize: s.capitalize, addNumber: s.addNumber }
  return {
    mode: "passphrase",
    items: generateMany(COUNT, () => generatePassphrase(options, wordlist)),
    bits: passphraseEntropy(options, wordlist.length),
    basis: `${words} words from ${formatNumber(wordlist.length, 0)}${s.separator === "digit" ? ", digits between" : ""}${s.addNumber ? ", one number" : ""}`,
  }
}

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(`${what} copied`)
  } catch {
    toast.error("Couldn't copy. Select it and copy by hand.")
  }
}

export function PasswordGenerator() {
  const [settings, setSettings] = useState<Settings>(DEFAULTS)
  const [batch, setBatch] = useState<Batch | null>(null)
  const [wordlist, setWordlist] = useState<readonly string[] | null>(null)
  const [wordlistFailed, setWordlistFailed] = useState(false)
  const [check, setCheck] = useState<StrengthCheck | null>(null)
  const [checkFailed, setCheckFailed] = useState(false)
  // The newest settings, for work that finishes after an await.
  const latest = useRef(settings)

  function produce(next: Settings, list = wordlist) {
    latest.current = next
    if (next.mode === "passphrase" && !list) {
      setBatch((b) => (b?.mode === "passphrase" ? b : null))
      setWordlistFailed(false)
      loadWordlist().then(
        (loaded) => {
          setWordlist(loaded)
          if (latest.current.mode === "passphrase") {
            const fresh = makeBatch(latest.current, loaded)
            if (fresh) setBatch(fresh)
          }
        },
        () => setWordlistFailed(true),
      )
      return
    }
    const fresh = makeBatch(next, list)
    // A half-typed length keeps the last good batch on screen.
    if (fresh) setBatch(fresh)
  }

  function change(patch: Partial<Settings>) {
    const next = { ...settings, ...patch }
    setSettings(next)
    produce(next)
  }

  useEffect(() => {
    // Random values only after hydration (the server can't know them, so its
    // HTML shows a placeholder), on the first frame after mount.
    const frame = requestAnimationFrame(() => setBatch((b) => b ?? makeBatch(DEFAULTS, null)))
    // The strength estimator is big; fetch it once the page is up.
    let live = true
    loadStrengthCheck().then(
      (fn) => live && setCheck(() => fn),
      () => live && setCheckFailed(true),
    )
    return () => {
      live = false
      cancelAnimationFrame(frame)
    }
  }, [])

  const lengthValue = readInt(settings.length, PASSWORD_LENGTH)
  const wordsValue = readInt(settings.words, WORD_COUNT)
  const chosenSets = CHARSET_KEYS.filter((k) => settings.sets[k])
  const shown = batch?.mode === settings.mode ? batch : null
  const noun = settings.mode === "password" ? "Password" : "Passphrase"

  return (
    <div className="grid gap-6">
      {/* The kind comes first on every screen: switching it changes the result below. */}
      <div className="segmented w-fit" role="radiogroup" aria-label="Kind">
        {MODES.map((m) => (
          <SegmentButton key={m.value} checked={settings.mode === m.value} onClick={() => change({ mode: m.value })}>
            {m.label}
          </SegmentButton>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:items-start">
        {/* Output first in the DOM: on a phone the password is what you came for. */}
        <ResultPanel label={noun} className="lg:col-start-2 lg:row-start-1">
          <Output
            batch={shown}
            noun={noun}
            check={check}
            checkFailed={checkFailed}
            waiting={settings.mode === "passphrase" && !wordlist && !wordlistFailed}
            failed={settings.mode === "passphrase" && wordlistFailed}
            onRegenerate={() => produce(settings)}
          />
        </ResultPanel>

        <div className="grid min-w-0 content-start gap-6 lg:col-start-1 lg:row-start-1">
          {settings.mode === "password" ? (
            <>
              <NumberField
                label="Length"
                value={settings.length}
                onChange={(length) => change({ length })}
                unit="chars"
                range={{ ...PASSWORD_LENGTH, step: 1 }}
                error={lengthValue === null ? `Use ${PASSWORD_LENGTH.min}–${PASSWORD_LENGTH.max}` : undefined}
              />
              <fieldset className="grid gap-3">
                <legend className="mb-3 text-sm font-medium">Characters</legend>
                {CHARSET_KEYS.map((key) => {
                  const only = chosenSets.length === 1 && settings.sets[key]
                  return (
                    <Toggle
                      key={key}
                      checked={settings.sets[key]}
                      disabled={only}
                      onChange={(on) => change({ sets: { ...settings.sets, [key]: on } })}
                      label={SET_LABELS[key].label}
                      description={only ? "At least one kind stays on" : SET_LABELS[key].sample}
                    />
                  )
                })}
                <Toggle
                  checked={settings.avoidLookAlikes}
                  onChange={(avoidLookAlikes) => change({ avoidLookAlikes })}
                  label="Avoid look-alikes"
                  description="Leaves out I l 1 | O 0, easier to read off paper"
                />
              </fieldset>
              <p className="text-xs text-muted-foreground">
                Every password has at least one character of each kind you chose.
              </p>
            </>
          ) : (
            <>
              <NumberField
                label="Words"
                value={settings.words}
                onChange={(words) => change({ words })}
                range={{ ...WORD_COUNT, step: 1 }}
                error={wordsValue === null ? `Use ${WORD_COUNT.min}–${WORD_COUNT.max}` : undefined}
              />
              <fieldset className="grid gap-1.5">
                <legend className="mb-1.5 text-sm font-medium">Separator</legend>
                <div className="segmented w-fit max-w-full flex-wrap" role="radiogroup" aria-label="Separator">
                  {SEPARATORS.map((sep) => (
                    <SegmentButton
                      key={sep}
                      checked={settings.separator === sep}
                      onClick={() => change({ separator: sep })}
                      aria-label={SEPARATOR_LABELS[sep].aria}
                      className={cn(sep.length === 1 && sep !== " " && "font-mono")}
                    >
                      {SEPARATOR_LABELS[sep].text}
                    </SegmentButton>
                  ))}
                </div>
              </fieldset>
              <div className="grid gap-3">
                <Toggle
                  checked={settings.capitalize}
                  onChange={(capitalize) => change({ capitalize })}
                  label="Capitalize words"
                />
                <Toggle
                  checked={settings.addNumber}
                  onChange={(addNumber) => change({ addNumber })}
                  label="Add a number"
                  description="One digit on the end of one random word"
                />
              </div>
              <p className="text-xs text-muted-foreground">
                Words:{" "}
                <a href={EFF_URL} target="_blank" rel="noopener noreferrer" className="text-text-accent hover:underline">
                  EFF large wordlist
                </a>
                ,{" "}
                <a href={LICENSE_URL} target="_blank" rel="noopener noreferrer license" className="text-text-accent hover:underline">
                  CC BY 3.0
                </a>
                .
              </p>
            </>
          )}
          <p className="text-xs text-muted-foreground">
            Made in your browser with its cryptographic random generator. Nothing is sent or saved.
          </p>
        </div>
      </div>

      <OwnPasswordCheck check={check} failed={checkFailed} />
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

function Output({
  batch,
  noun,
  check,
  checkFailed,
  waiting,
  failed,
  onRegenerate,
}: {
  batch: Batch | null
  noun: string
  check: StrengthCheck | null
  checkFailed: boolean
  waiting: boolean
  failed: boolean
  onRegenerate: () => void
}) {
  const [first, ...rest] = batch?.items ?? []
  // zxcvbn on a 128-character password takes a moment; don't hold up the slider for it.
  const deferredFirst = useDeferredValue(first)
  const strength = check && deferredFirst ? check(deferredFirst) : null
  const rating = batch ? rateEntropy(batch.bits) : null

  return (
    <>
      <div className="grid gap-3">
        <SectionLabel>Your {noun.toLowerCase()}</SectionLabel>
        <output
          className={cn(
            "block min-h-[4.5rem] rounded-lg bg-muted/50 px-3 py-3 font-mono text-xl leading-snug break-all select-all sm:text-2xl",
            !first && "text-muted-foreground",
          )}
        >
          {first ?? (failed ? "Couldn't load the wordlist." : waiting ? "Loading words…" : "Generating…")}
        </output>
        <p className="sr-only" role="status">
          {batch ? `${batch.items.length} new ${noun.toLowerCase()}s generated` : ""}
        </p>
        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
          <Button
            type="button"
            onClick={() => first && copy(first, noun)}
            disabled={!first}
            className="max-md:h-11 max-md:px-4 max-md:text-base"
          >
            <Copy />
            Copy
          </Button>
          <Button type="button" variant="outline" onClick={onRegenerate} className="max-md:h-11 max-md:px-4 max-md:text-base">
            <Refresh />
            {failed ? "Try again" : "Regenerate"}
          </Button>
        </div>
      </div>

      {batch && rating && (
        <dl className="divide-y border-y">
          <ResultRow
            label="Entropy"
            hint={batch.basis}
            value={
              <>
                <span className="text-base font-medium">{formatNumber(batch.bits, 0)}</span>
                <span className="ml-1 text-xs text-muted-foreground">bits</span>
                <RatingBadge rating={rating} />
              </>
            }
          />
          <ResultRow
            label="zxcvbn estimate"
            hint="Pattern-aware guess count"
            value={strength ? <ScoreValue strength={strength} /> : checkFailed ? "Unavailable" : "Loading…"}
          />
          <ResultRow
            label="Time to crack"
            hint="Offline, slow hash, 10 000 guesses/s"
            value={strength ? strength.crackTime : "—"}
          />
        </dl>
      )}

      {rest.length > 0 && (
        <section className="grid gap-2" aria-labelledby="pw-more">
          <SectionLabel id="pw-more">More to choose from</SectionLabel>
          <ul className="divide-y border-y">
            {rest.map((item, i) => (
              <li key={item} className="flex items-center gap-2 py-1">
                <span className="min-w-0 flex-1 font-mono text-sm break-all select-all max-md:text-base">{item}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => copy(item, noun)}
                  aria-label={`Copy ${noun.toLowerCase()} ${i + 2}`}
                  className="size-11 shrink-0 text-muted-foreground md:size-9"
                >
                  <Copy />
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  )
}

const TONE_CLASS: Record<EntropyRating["tone"], string> = {
  weak: "bg-destructive/10 text-destructive",
  fair: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  strong: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  great: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
}

function RatingBadge({ rating }: { rating: EntropyRating }) {
  return (
    <span className={cn("ml-2 inline-block rounded-md px-1.5 py-0.5 text-xs font-medium", TONE_CLASS[rating.tone])}>
      {rating.label}
    </span>
  )
}

const SCORE_BAR = ["bg-destructive", "bg-destructive", "bg-amber-500", "bg-emerald-500", "bg-emerald-500"]

function ScoreMeter({ score }: { score: number }) {
  return (
    <span aria-hidden className="inline-grid w-20 grid-cols-4 gap-0.5 align-middle">
      {[0, 1, 2, 3].map((i) => (
        <span key={i} className={cn("h-1.5 rounded-full", i < Math.max(score, 1) ? SCORE_BAR[score] : "bg-muted")} />
      ))}
    </span>
  )
}

function ScoreValue({ strength }: { strength: Strength }) {
  return (
    <span className="inline-flex items-center gap-2">
      <ScoreMeter score={strength.score} />
      <span>
        {SCORE_LABELS[strength.score]} <span className="text-xs text-muted-foreground">{strength.score}/4</span>
      </span>
    </span>
  )
}

/**
 * Runs zxcvbn on a password the visitor types. Lives in component state only:
 * not in the URL, storage, analytics or any request.
 */
function OwnPasswordCheck({ check, failed }: { check: StrengthCheck | null; failed: boolean }) {
  const id = useId()
  const [value, setValue] = useState("")
  const [visible, setVisible] = useState(false)
  const deferred = useDeferredValue(value)
  const strength = check && deferred ? check(deferred) : null

  return (
    <section aria-labelledby={`${id}-h`} className="grid gap-4 glass rounded-xl p-4 sm:p-6">
      <div className="grid gap-1">
        <h2 id={`${id}-h`} className="text-base font-medium">
          Check your own password
        </h2>
        <p id={`${id}-note`} className="text-xs text-muted-foreground">
          Checked right here on your device with zxcvbn. It never leaves this page and isn&apos;t saved anywhere.
        </p>
      </div>
      <div className="grid gap-1.5 lg:max-w-xl">
        <label htmlFor={`${id}-input`} className="text-sm font-medium">
          Password to check
        </label>
        <div className="relative">
          <Input
            id={`${id}-input`}
            type={visible ? "text" : "password"}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            aria-describedby={`${id}-note`}
            // Keep password managers from offering to save or fill it.
            data-1p-ignore
            data-lpignore="true"
            data-bwignore
            className="h-10 pr-12 font-mono max-md:h-11 max-md:text-base md:text-sm"
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => setVisible((v) => !v)}
            aria-label={visible ? "Hide password" : "Show password"}
            aria-pressed={visible}
            className="absolute inset-y-0 right-0 h-full w-11 text-muted-foreground md:w-10"
          >
            {visible ? <EyeSlash /> : <Eye />}
          </Button>
        </div>
      </div>

      {value &&
        (strength ? (
          <div className="grid gap-3 lg:max-w-xl" aria-live="polite">
            <dl className="divide-y border-y">
              <ResultRow label="Strength" value={<ScoreValue strength={strength} />} />
              <ResultRow label="Time to crack" hint="Offline, slow hash, 10 000 guesses/s" value={strength.crackTime} />
              <ResultRow label="Online, rate-limited" hint="100 guesses/hour" value={strength.onlineCrackTime} />
            </dl>
            {(strength.warning || strength.suggestions.length > 0) && (
              <div className="grid gap-1 text-sm">
                {strength.warning && <p className="text-warning-text">{strength.warning}</p>}
                {strength.suggestions.length > 0 && (
                  <ul className="list-disc pl-5 text-muted-foreground">
                    {strength.suggestions.map((s) => (
                      <li key={s}>{s}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            {failed ? "The strength checker couldn't load. Reload the page to try again." : "Loading the strength checker…"}
          </p>
        ))}
    </section>
  )
}
