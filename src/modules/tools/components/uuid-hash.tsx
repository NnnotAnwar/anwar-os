"use client"

import { useEffect, useId, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react"
import { toast } from "sonner"
import { CheckCircle, Copy, FileIcon, Refresh, Upload, WarningCircle, X } from "@/components/icons"
import { Toggle } from "@/components/editor-fields"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"
import { formatNumber, parseNumberInput } from "../lib/format"
import {
  ALGORITHMS,
  ALGO_BY_ID,
  DEFAULT_ALGOS,
  HMAC_INFO,
  matchesExpected,
  parseExpected,
  sameLengthAlgos,
  sortAlgos,
  toBase64,
  toHex,
  type HashAlgo,
  type HashResult,
} from "../lib/hash"
import {
  ID_COUNT,
  NANOID_LENGTH,
  generateIds,
  inspectId,
  randomBits,
  type IdKind,
  type IdOptions,
  type NanoAlphabet,
} from "../lib/ids"
import { CancelledError, releaseHasher, startHash, type Running } from "./hash-client"
import { NumberField, ResultPanel, ResultRow, SectionLabel } from "./fields"

type Section = "ids" | "hash"

const SEGMENT =
  "text-small flex h-8 items-center justify-center rounded-lg px-3 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 max-md:min-h-11 max-md:px-2"
const CHIP =
  "text-small flex h-8 items-center justify-center gap-1 rounded-full border px-3 text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 max-md:h-11 max-md:px-4 aria-checked:border-accent-500 aria-checked:bg-secondary aria-checked:text-foreground"
const ICON_BUTTON = "size-11 shrink-0 text-muted-foreground md:size-8"
const FIELD = "h-10 font-mono max-md:h-11 max-md:text-base md:text-sm"

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(`${what} copied`)
  } catch {
    toast.error("Couldn't copy. Select it and copy by hand.")
  }
}

function CopyButton({ text, what, label }: { text: string; what: string; label: string }) {
  return (
    <Button type="button" variant="ghost" size="icon" onClick={() => copy(text, what)} aria-label={label} className={ICON_BUTTON}>
      <Copy />
    </Button>
  )
}

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  label: string
  value: T
  options: { value: T; label: string }[]
  onChange: (value: T) => void
  className?: string
}) {
  return (
    <div className={cn("segmented", className)} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(SEGMENT, value === o.value && "segment-active text-foreground")}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${formatNumber(bytes, 0)} ${bytes === 1 ? "byte" : "bytes"}`
  const units = ["KB", "MB", "GB", "TB"]
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return `${formatNumber(value, value < 10 ? 1 : 0)} ${units[unit]}`
}

const SECTIONS: { value: Section; label: string }[] = [
  { value: "ids", label: "IDs" },
  { value: "hash", label: "Hash" },
]

export function UuidHash() {
  const [section, setSection] = useState<Section>("ids")
  return (
    <div className="grid gap-6">
      <Segmented label="Tool" value={section} options={SECTIONS} onChange={setSection} className="w-fit [&>button]:min-w-20" />
      {/* Both stay mounted so switching back keeps what was typed. */}
      <div hidden={section !== "ids"}>
        <IdSection />
      </div>
      <div hidden={section !== "hash"}>
        <HashSection />
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// IDs

type IdSettings = {
  kind: IdKind
  count: string
  uppercase: boolean
  noHyphens: boolean
  nanoLength: string
  nanoAlphabet: NanoAlphabet
}

const ID_DEFAULTS: IdSettings = {
  kind: "uuid4",
  count: "5",
  uppercase: false,
  noHyphens: false,
  nanoLength: "21",
  nanoAlphabet: "url",
}

const KINDS: { value: IdKind; label: string }[] = [
  { value: "uuid4", label: "UUID v4" },
  { value: "uuid7", label: "UUID v7" },
  { value: "ulid", label: "ULID" },
  { value: "nanoid", label: "NanoID" },
]

const KIND_HINTS: Record<IdKind, string> = {
  uuid4: "Fully random. The usual choice.",
  uuid7: "Starts with the time, so new IDs sort last. Good database keys.",
  ulid: "26 characters, starts with the time, sorts as text.",
  nanoid: "Short random ID for URLs and the like.",
}

const ALPHABETS: { value: NanoAlphabet; label: string }[] = [
  { value: "url", label: "A–z 0–9 _-" },
  { value: "alnum", label: "A–z 0–9" },
  { value: "lower", label: "a–z 0–9" },
]

const readInt = (text: string, range: { min: number; max: number }) => {
  const value = parseNumberInput(text)
  return Number.isInteger(value) && value >= range.min && value <= range.max ? value : null
}

function toOptions(s: IdSettings): IdOptions | null {
  const count = readInt(s.count, ID_COUNT)
  const nanoLength = readInt(s.nanoLength, NANOID_LENGTH)
  if (count === null || (s.kind === "nanoid" && nanoLength === null)) return null
  return { ...s, count, nanoLength: nanoLength ?? 21 }
}

type IdBatch = { kind: IdKind; items: string[] }

function IdSection() {
  const [settings, setSettings] = useState(ID_DEFAULTS)
  const [batch, setBatch] = useState<IdBatch | null>(null)

  function produce(next: IdSettings) {
    const options = toOptions(next)
    // A half-typed count keeps the last batch on screen.
    if (options) setBatch({ kind: options.kind, items: generateIds(options) })
  }

  function change(patch: Partial<IdSettings>) {
    const next = { ...settings, ...patch }
    setSettings(next)
    produce(next)
  }

  useEffect(() => {
    // Random values only after hydration, on the first frame after mount.
    const frame = requestAnimationFrame(() =>
      setBatch((b) => b ?? { kind: ID_DEFAULTS.kind, items: generateIds(toOptions(ID_DEFAULTS)!) }),
    )
    return () => cancelAnimationFrame(frame)
  }, [])

  const isUuid = settings.kind === "uuid4" || settings.kind === "uuid7"
  const countValue = readInt(settings.count, ID_COUNT)
  const lengthValue = readInt(settings.nanoLength, NANOID_LENGTH)
  const bits = randomBits({ kind: settings.kind, nanoLength: lengthValue ?? 21, nanoAlphabet: settings.nanoAlphabet })
  const items = batch?.items ?? []
  const kindLabel = KINDS.find((k) => k.value === settings.kind)!.label

  return (
    <div className="grid gap-6">
      <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:items-start">
        {/* The type first, then the IDs: switching type changes them. */}
        <div className="grid min-w-0 content-start gap-1.5 lg:col-start-1 lg:row-start-1">
          <span aria-hidden className="text-sm font-medium">
            Type
          </span>
          <Segmented
            label="Type"
            value={settings.kind}
            options={KINDS}
            onChange={(kind) => change({ kind })}
            className="grid w-full grid-cols-4"
          />
          <p className="text-xs text-muted-foreground">{KIND_HINTS[settings.kind]}</p>
        </div>

        <ResultPanel label="Generated IDs" className="lg:col-start-2 lg:row-span-2 lg:row-start-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SectionLabel>
              {items.length > 0 ? `${items.length} × ${kindLabel}` : kindLabel}
            </SectionLabel>
            <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto">
              <Button
                type="button"
                onClick={() => copy(items.join("\n"), items.length === 1 ? "ID" : `${items.length} IDs`)}
                disabled={items.length === 0}
                className="max-md:h-11 max-md:text-base"
              >
                <Copy />
                {items.length === 1 ? "Copy" : "Copy all"}
              </Button>
              <Button type="button" variant="outline" onClick={() => produce(settings)} className="max-md:h-11 max-md:text-base">
                <Refresh />
                Regenerate
              </Button>
            </div>
          </div>
          <p className="sr-only" role="status">
            {batch ? `${batch.items.length} new IDs generated` : ""}
          </p>
          {items.length === 0 ? (
            <p className="text-sm text-muted-foreground">Generating…</p>
          ) : (
            <ol className="divide-y border-y">
              {items.map((item, i) => (
                <li key={item} className="flex min-w-0 items-center gap-2 py-0.5">
                  <span aria-hidden className="w-6 shrink-0 text-right text-xs text-muted-foreground tabular">
                    {i + 1}
                  </span>
                  <span className="min-w-0 flex-1 font-mono text-sm break-all select-all max-md:text-[15px]">{item}</span>
                  <CopyButton text={item} what="ID" label={`Copy ID ${i + 1}`} />
                </li>
              ))}
            </ol>
          )}
          <p className="text-xs text-muted-foreground">
            About {formatNumber(bits, 0)} random bits each, from your browser&apos;s cryptographic generator. Nothing is
            sent or saved.
          </p>
        </ResultPanel>

        <div className="grid min-w-0 content-start gap-6 lg:col-start-1 lg:row-start-2">
          <NumberField
            label="How many"
            value={settings.count}
            onChange={(count) => change({ count })}
            range={{ ...ID_COUNT, step: 1 }}
            error={countValue === null ? `Use ${ID_COUNT.min}–${ID_COUNT.max}` : undefined}
          />
          {isUuid && (
            <div className="grid gap-3">
              <Toggle checked={settings.uppercase} onChange={(uppercase) => change({ uppercase })} label="Uppercase" />
              <Toggle
                checked={settings.noHyphens}
                onChange={(noHyphens) => change({ noHyphens })}
                label="No hyphens"
                description="32 hex digits in a row"
              />
            </div>
          )}
          {settings.kind === "nanoid" && (
            <>
              <NumberField
                label="Length"
                value={settings.nanoLength}
                onChange={(nanoLength) => change({ nanoLength })}
                unit="chars"
                range={{ ...NANOID_LENGTH, step: 1 }}
                error={lengthValue === null ? `Use ${NANOID_LENGTH.min}–${NANOID_LENGTH.max}` : undefined}
              />
              <div className="grid gap-1.5">
                <span className="text-sm font-medium">Characters</span>
                <Segmented
                  label="Characters"
                  value={settings.nanoAlphabet}
                  options={ALPHABETS}
                  onChange={(nanoAlphabet) => change({ nanoAlphabet })}
                  className="grid w-full grid-cols-3 font-mono"
                />
              </div>
            </>
          )}
        </div>
      </div>

      <IdInspector />
    </div>
  )
}

function formatLocal(ms: number) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" }).format(ms)
}

function IdInspector() {
  const id = useId()
  const [value, setValue] = useState("")
  const result = useMemo(() => (value.trim() ? inspectId(value) : null), [value])

  let isoTime: string | null = null
  if (result?.ok && result.time !== undefined) {
    const date = new Date(result.time)
    isoTime = Number.isNaN(date.getTime())
      ? null
      : result.subMsTicks !== undefined
        ? date.toISOString().replace("Z", `${String(result.subMsTicks).padStart(4, "0")}Z`)
        : date.toISOString()
  }

  return (
    <section aria-labelledby={`${id}-h`} className="grid gap-4 glass rounded-xl p-4 sm:p-6">
      <div className="grid gap-1">
        <h2 id={`${id}-h`} className="text-base font-medium">
          Inspect an ID
        </h2>
        <p className="text-xs text-muted-foreground">Paste a UUID or ULID to see its version and, if it has one, its time.</p>
      </div>
      <div className="grid gap-1.5 lg:max-w-xl">
        <label htmlFor={`${id}-input`} className="text-sm font-medium">
          UUID or ULID
        </label>
        <Input
          id={`${id}-input`}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="018f…-… or 01J…"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          aria-invalid={result && !result.ok ? true : undefined}
          aria-describedby={`${id}-out`}
          className={FIELD}
        />
      </div>
      <div id={`${id}-out`} className="lg:max-w-xl">
        {result &&
          (result.ok ? (
            <dl className="divide-y border-y">
              <ResultRow label="Format" value={result.format} />
              {result.special && (
                <ResultRow label="Kind" value={result.special === "nil" ? "Nil UUID (all zeros)" : "Max UUID (all ones)"} />
              )}
              {result.version !== undefined && (
                <ResultRow label="Version" value={`${result.version} · ${result.versionLabel}`} />
              )}
              {result.variant && <ResultRow label="Variant" value={result.variant} />}
              {isoTime && result.time !== undefined && (
                <>
                  <ResultRow label="Time (UTC)" value={<span className="font-mono [overflow-wrap:anywhere]">{isoTime}</span>} />
                  <ResultRow label="Your time" value={formatLocal(result.time)} />
                </>
              )}
              {result.format === "ULID" ? (
                <ResultRow label="As UUID" value={<span className="font-mono [overflow-wrap:anywhere]">{result.uuid}</span>} />
              ) : (
                result.ulid && (
                  <ResultRow label="As ULID" value={<span className="font-mono [overflow-wrap:anywhere]">{result.ulid}</span>} />
                )
              )}
            </dl>
          ) : (
            <p className="text-sm text-destructive">{result.message}</p>
          ))}
      </div>
    </section>
  )
}

// ---------------------------------------------------------------------------
// Hash

type SourceMode = "text" | "file"

const SOURCES: { value: SourceMode; label: string }[] = [
  { value: "text", label: "Text" },
  { value: "file", label: "File" },
]

type Computed = { key: string; results: HashResult[]; skipped: HashAlgo[]; ms: number | null }
type Progress = { done: number; total: number }

const encoder = new TextEncoder()

function HashSection() {
  const uid = useId()
  const [mode, setMode] = useState<SourceMode>("text")
  const [text, setText] = useState("")
  const [file, setFile] = useState<File | null>(null)
  const [algos, setAlgos] = useState<HashAlgo[]>(DEFAULT_ALGOS)
  const [uppercase, setUppercase] = useState(false)
  const [hmacOn, setHmacOn] = useState(false)
  const [hmacKey, setHmacKey] = useState("")
  const [expected, setExpected] = useState("")
  const [computed, setComputed] = useState<Computed | null>(null)
  const [progress, setProgress] = useState<Progress | null>(null)
  const [error, setError] = useState<{ key: string; message: string } | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const dragDepth = useRef(0)
  const fileInput = useRef<HTMLInputElement>(null)
  const running = useRef<Running | null>(null)

  const picked = useMemo(() => sortAlgos(hmacOn ? [...algos, "hmac-sha256"] : algos), [algos, hmacOn])
  const hasInput = mode === "text" ? text.length > 0 : file !== null
  // Identifies what the results on screen were made from.
  const fileKey = file ? `${file.name}:${file.size}:${file.lastModified}` : ""
  const key = `${mode}|${mode === "text" ? text : fileKey}|${picked.join(",")}|${hmacOn ? hmacKey : ""}`

  useEffect(() => {
    if (!hasInput) return
    const source = mode === "text" ? ({ kind: "text", text } as const) : ({ kind: "file", file: file! } as const)
    // Typing waits a beat; a picked file starts right away.
    const timer = setTimeout(
      () => {
        running.current?.cancel()
        const started = performance.now()
        const job = startHash({ source, algos: picked, hmacKey }, (done, total) => setProgress({ done, total }))
        running.current = job
        if (mode === "file") setProgress({ done: 0, total: file!.size })
        job.promise.then(
          (outcome) => {
            setComputed({ key, ...outcome, ms: mode === "file" ? performance.now() - started : null })
            setError(null)
            setProgress(null)
          },
          (err: unknown) => {
            if (err instanceof CancelledError) return
            setError({ key, message: err instanceof Error ? err.message : "Couldn't hash this." })
            setProgress(null)
          },
        )
      },
      mode === "text" ? 120 : 0,
    )
    return () => {
      clearTimeout(timer)
      running.current?.cancel()
      running.current = null
    }
    // `key` covers mode, text, file, picked and the HMAC key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, hasInput])

  useEffect(() => releaseHasher, [])

  function pickFile(list: FileList | null) {
    const next = list?.[0]
    if (!next) return
    setFile(next)
    setComputed(null)
    setError(null)
  }

  function cancelFile() {
    running.current?.cancel()
    running.current = null
    setProgress(null)
    setFile(null)
    setComputed(null)
  }

  function toggleAlgo(algo: HashAlgo) {
    setAlgos((list) => {
      if (!list.includes(algo)) return [...list, algo]
      // One always stays on (HMAC counts).
      return list.length > 1 || hmacOn ? list.filter((a) => a !== algo) : list
    })
  }

  const fresh = computed?.key === key
  // While typing, the last text's hashes stay up until the new ones land (a few ms).
  const shown = hasInput && computed && (fresh || (mode === "text" && computed.key.startsWith("text|"))) ? computed : null
  const shownError = hasInput && error?.key === key ? error.message : null
  const parsedExpected = expected.trim() ? parseExpected(expected) : null
  const matches = shown && parsedExpected ? shown.results.filter((r) => matchesExpected(r.bytes, parsedExpected)) : []
  const lengthHint = parsedExpected && shown && matches.length === 0 ? sameLengthAlgos(parsedExpected, picked) : []
  const textBytes = useMemo(() => (mode === "text" ? encoder.encode(text).length : 0), [mode, text])
  const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer.types).includes("Files")

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:items-start">
      {/* Phone order: input, results, then the algorithm settings. */}
      <div className="grid min-w-0 content-start gap-3 lg:col-start-1 lg:row-start-1">
        <Segmented label="Input" value={mode} options={SOURCES} onChange={setMode} className="grid w-full grid-cols-2" />
        {mode === "text" ? (
          <div className="grid gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor={`${uid}-text`} className="text-sm font-medium">
                Text to hash
              </label>
              {text && (
                <button
                  type="button"
                  onClick={() => setText("")}
                  className="-mr-1.5 flex min-h-11 items-center rounded-md px-1.5 text-xs text-text-accent outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-7"
                >
                  Clear
                </button>
              )}
            </div>
            <Textarea
              id={`${uid}-text`}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Type or paste text"
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              aria-describedby={`${uid}-text-hint`}
              className="min-h-32 resize-y font-mono text-sm [field-sizing:fixed] max-md:text-base md:min-h-48"
            />
            <p id={`${uid}-text-hint`} className="text-xs text-muted-foreground tabular">
              {formatBytes(textBytes)}, UTF-8, exactly as typed (line breaks and trailing spaces count).
            </p>
          </div>
        ) : (
          <div
            onDragEnter={(e) => {
              if (!hasFiles(e)) return
              e.preventDefault()
              dragDepth.current++
              setDragOver(true)
            }}
            onDragOver={(e) => {
              if (!hasFiles(e)) return
              e.preventDefault()
              e.dataTransfer.dropEffect = "copy"
            }}
            onDragLeave={(e) => {
              if (!hasFiles(e)) return
              dragDepth.current = Math.max(0, dragDepth.current - 1)
              if (dragDepth.current === 0) setDragOver(false)
            }}
            onDrop={(e) => {
              if (!hasFiles(e)) return
              e.preventDefault()
              dragDepth.current = 0
              setDragOver(false)
              pickFile(e.dataTransfer.files)
            }}
            className={cn(
              "grid min-w-0 justify-items-center gap-2 rounded-xl text-center transition-colors pointer-fine:border-2 pointer-fine:border-dashed pointer-fine:border-hairline pointer-fine:px-4 pointer-fine:py-6",
              dragOver && "border-accent-500 bg-secondary/60",
            )}
          >
            <Upload className="size-6 text-text-accent pointer-coarse:hidden" />
            <input
              ref={fileInput}
              type="file"
              className="sr-only"
              tabIndex={-1}
              aria-hidden
              onChange={(e) => {
                pickFile(e.target.files)
                e.target.value = "" // so picking the same file again still fires
              }}
            />
            <Button
              type="button"
              onClick={() => fileInput.current?.click()}
              aria-describedby={`${uid}-file-hint`}
              className="h-11 px-5 text-base max-md:w-full pointer-coarse:h-14 pointer-coarse:w-full"
            >
              <FileIcon className="size-5!" />
              {file ? "Choose another file" : "Choose a file"}
            </Button>
            <p id={`${uid}-file-hint`} className="text-xs text-muted-foreground">
              <span className="pointer-coarse:hidden">or drop it here. </span>Any size; big files are read in pieces.
              <span className="mt-1 block font-medium text-foreground">Files never leave your device.</span>
            </p>
          </div>
        )}
        {mode === "file" && file && (
          <div className="flex min-w-0 items-center gap-2 rounded-lg bg-muted/50 py-1 pr-1 pl-3">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{file.name || "Unnamed file"}</span>
              <span className="block text-xs text-muted-foreground tabular">{formatBytes(file.size)}</span>
            </span>
            <Button type="button" variant="ghost" size="icon" onClick={cancelFile} aria-label="Remove file" className={ICON_BUTTON}>
              <X />
            </Button>
          </div>
        )}
      </div>

      <ResultPanel label="Hashes" className="lg:col-start-2 lg:row-span-2 lg:row-start-1">
        <div className="grid gap-1.5">
          <label htmlFor={`${uid}-expected`} className="text-sm font-medium">
            Compare with
          </label>
          <Input
            id={`${uid}-expected`}
            value={expected}
            onChange={(e) => setExpected(e.target.value)}
            placeholder="Paste the expected checksum (optional)"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            aria-describedby={`${uid}-verdict`}
            className={FIELD}
          />
          <div id={`${uid}-verdict`} role="status" className="min-h-5 text-sm">
            {expected.trim() &&
              (!parsedExpected ? (
                <p className="text-muted-foreground">That doesn&apos;t look like a hex or base64 checksum.</p>
              ) : !shown || !fresh ? null : matches.length > 0 ? (
                <p className="flex items-start gap-1.5 font-medium text-emerald-700 dark:text-emerald-300">
                  <CheckCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
                  Match: {matches.map((m) => ALGO_BY_ID[m.algo].label).join(", ")}
                </p>
              ) : (
                <div className="grid gap-0.5">
                  <p className="flex items-start gap-1.5 font-medium text-destructive">
                    <WarningCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
                    No match
                  </p>
                  {lengthHint.length > 0 && (
                    <p className="text-xs text-muted-foreground">
                      It has the length of {lengthHint.map((a) => a.label).join(" or ")}. Turn{" "}
                      {lengthHint.length === 1 ? "it" : "them"} on below.
                    </p>
                  )}
                </div>
              ))}
          </div>
        </div>

        {progress && progress.total > 0 && (
          <div className="grid gap-1.5">
            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground tabular">
              <span>
                Hashing… {formatBytes(progress.done)} of {formatBytes(progress.total)}
              </span>
              <span>{formatNumber((progress.done / progress.total) * 100, 0)}%</span>
            </div>
            <div
              role="progressbar"
              aria-label="Hashing progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round((progress.done / progress.total) * 100)}
              className="h-1.5 overflow-hidden rounded-full bg-muted"
            >
              <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${(progress.done / progress.total) * 100}%` }} />
            </div>
          </div>
        )}

        {shownError ? (
          <p className="text-sm text-destructive">{shownError}</p>
        ) : !hasInput ? (
          <p className="text-sm text-muted-foreground">
            {mode === "text" ? "Type or paste text to see its hashes." : "Choose a file to see its hashes."}
          </p>
        ) : shown ? (
          <ul className="grid gap-2">
            {shown.results.map((r) => (
              <HashRow key={r.algo} result={r} uppercase={uppercase} match={matches.includes(r)} />
            ))}
            {shown.skipped.map((algo) => (
              <li key={algo} className="rounded-lg border px-3 py-2 text-sm">
                <span className="font-medium">{ALGO_BY_ID[algo].label}</span>
                <span className="block text-xs text-muted-foreground">This browser can&apos;t run it.</span>
              </li>
            ))}
          </ul>
        ) : (
          !progress && <p className="text-sm text-muted-foreground">Hashing…</p>
        )}
        {shown && fresh && shown.ms !== null && file && (
          <p className="text-xs text-muted-foreground tabular">
            {formatBytes(file.size)} hashed in {formatNumber(shown.ms / 1000, shown.ms < 10_000 ? 1 : 0)} s.
          </p>
        )}
      </ResultPanel>

      <div className="grid min-w-0 content-start gap-6 lg:col-start-1 lg:row-start-2">
        <fieldset className="grid gap-1.5">
          <legend className="mb-1.5 text-sm font-medium">Algorithms</legend>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Algorithms">
            {ALGORITHMS.map((a) => (
              <button
                key={a.id}
                type="button"
                role="checkbox"
                aria-checked={algos.includes(a.id)}
                onClick={() => toggleAlgo(a.id)}
                className={CHIP}
              >
                {a.label}
              </button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            MD5 and SHA-1 are broken for security; fine for spotting a corrupt download. CRC32 and xxHash64 are fast
            checksums.
          </p>
        </fieldset>
        <div className="grid gap-3">
          <Toggle checked={uppercase} onChange={setUppercase} label="Uppercase hex" />
          <Toggle
            checked={hmacOn}
            onChange={(on) => {
              setHmacOn(on)
              // Turning HMAC off with nothing else picked would leave no hash at all.
              if (!on && algos.length === 0) setAlgos(["sha256"])
            }}
            label="HMAC-SHA256"
            description="A keyed hash, e.g. to check a webhook signature"
          />
          {hmacOn && (
            <div className="grid gap-1.5">
              <label htmlFor={`${uid}-key`} className="text-sm font-medium">
                Secret key
              </label>
              <Input
                id={`${uid}-key`}
                value={hmacKey}
                onChange={(e) => setHmacKey(e.target.value)}
                placeholder="UTF-8 text"
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                data-1p-ignore
                data-lpignore="true"
                data-bwignore
                className={FIELD}
              />
            </div>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          Hashed on this device. Text, files and keys are never sent or saved.
        </p>
      </div>
    </div>
  )
}

function HashRow({ result, uppercase, match }: { result: HashResult; uppercase: boolean; match: boolean }) {
  const info = result.algo === "hmac-sha256" ? HMAC_INFO : ALGO_BY_ID[result.algo]
  const hex = toHex(result.bytes)
  const shownHex = uppercase ? hex.toUpperCase() : hex
  const base64 = toBase64(result.bytes)
  return (
    <li
      className={cn(
        "grid min-w-0 gap-1 rounded-lg border px-3 py-2",
        match && "border-emerald-500/60 bg-emerald-500/10",
      )}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-sm font-medium">{info.label}</span>
        {info.note && (
          <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 text-xs text-amber-700 dark:text-amber-300">{info.note}</span>
        )}
        {match && (
          <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
            <CheckCircle className="size-3.5" aria-hidden />
            Matches
          </span>
        )}
      </div>
      <Value label="Hex" value={shownHex} copyLabel={`Copy ${info.label} hex`} what={`${info.label} hex`} />
      <Value label="Base64" value={base64} copyLabel={`Copy ${info.label} base64`} what={`${info.label} base64`} small />
    </li>
  )
}

function Value({
  label,
  value,
  copyLabel,
  what,
  small,
}: {
  label: ReactNode
  value: string
  copyLabel: string
  what: string
  small?: boolean
}) {
  return (
    // On phones the label sits above the value so the digits get the full width.
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 sm:grid-cols-[3rem_minmax(0,1fr)_auto]">
      <span className="col-span-2 text-xs text-muted-foreground sm:col-span-1">{label}</span>
      <span
        className={cn(
          "min-w-0 font-mono break-all select-all",
          small ? "text-xs text-muted-foreground" : "text-sm max-md:text-[15px]",
        )}
      >
        {value}
      </span>
      <CopyButton text={value} what={what} label={copyLabel} />
    </div>
  )
}
