"use client"

import { useEffect, useId, useRef, useState, useSyncExternalStore, type ComponentProps, type ReactNode } from "react"
import { toast } from "sonner"
import { ChevronDown, Copy, Loader2Icon, Pencil, Plus, X } from "@/components/icons"
import { scrollBehavior } from "@/components/motion"
import { Collapse } from "@/components/motion/presence"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import {
  creatorsOf,
  emptySource,
  formatReference,
  inTextNameDate,
  inTextNumeric,
  missingFields,
  normalizeDoi,
  orderReferences,
  parseSaved,
  SOURCE_TYPES,
  sourceFromCsl,
  toHtml,
  toPlain,
  type CitationLang,
  type Creator,
  type FormatOptions,
  type Rich,
  type SavedReference,
  type Source,
  type SourceType,
  type ThesisKind,
} from "../lib/citation"
import { ResultPanel, SectionLabel } from "./fields"

/** The saved reference list (the form inputs, so it re-renders in any style). */
const REFS_KEY = "anwar-os:tools:citation:refs"
/** Style, system, language and capitals. */
const PREFS_KEY = "anwar-os:tools:citation:prefs"

type Prefs = {
  style: "iso" | "apa"
  system: "numeric" | "name-date"
  lang: CitationLang
  caps: boolean
}
const DEFAULT_PREFS: Prefs = {
  style: "iso",
  system: "numeric",
  lang: "cs",
  caps: true,
}

const THESIS_KINDS: { value: ThesisKind; label: string }[] = [
  { value: "bachelor", label: "Bachelor" },
  { value: "master", label: "Master" },
  { value: "doctoral", label: "Doctoral" },
]

/** Optional details that live behind "More fields" until they have a value. */
const MORE_FIELDS = ["subtitle", "edition", "series", "isbn", "issn", "articleNumber", "place", "publisher"] as const

const segmentClass = (active: boolean) =>
  cn(
    "text-small flex h-8 min-w-0 items-center justify-center rounded-lg px-2 text-center text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 max-md:min-h-11",
    active && "segment-active text-foreground",
  )

/*
 * localStorage as an external store: read during render (cached by the raw
 * string so snapshots are stable), written through `write`, which also tells
 * every subscriber. Other tabs come in through the storage event. When storage
 * is unavailable (private mode) values live in memory for the visit.
 */
const memory = new Map<string, string>()
const listeners = new Set<() => void>()

function readRaw(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return memory.get(key) ?? null
  }
}

function write(key: string, value: unknown) {
  const raw = JSON.stringify(value)
  try {
    localStorage.setItem(key, raw)
  } catch {
    memory.set(key, raw)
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

function cachedReader<T>(key: string, parse: (raw: string | null) => T) {
  let last: { raw: string | null; value: T } | null = null
  return () => {
    const raw = readRaw(key)
    if (!last || last.raw !== raw) last = { raw, value: parse(raw) }
    return last.value
  }
}

function readPrefs(raw: string | null): Prefs {
  try {
    const v = raw ? (JSON.parse(raw) as Partial<Prefs>) : {}
    return {
      style: v.style === "apa" ? "apa" : "iso",
      system: v.system === "name-date" ? "name-date" : "numeric",
      lang: v.lang === "en" ? "en" : "cs",
      caps: typeof v.caps === "boolean" ? v.caps : true,
    }
  } catch {
    return DEFAULT_PREFS
  }
}

const NO_REFS: SavedReference[] = []
const readRefs = cachedReader(REFS_KEY, parseSaved)
const readStoredPrefs = cachedReader(PREFS_KEY, readPrefs)
const noSubscribe = () => () => {}

/** Today as YYYY-MM-DD in the user's own time zone. */
function today(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

const newId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`)

/** Copies with an HTML flavour (italics survive a paste into Word) and a plain one. */
async function copyText(plain: string, html: string | null, done: string) {
  try {
    if (html && typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([plain], { type: "text/plain" }),
        }),
      ])
    } else {
      await navigator.clipboard.writeText(plain)
    }
    toast.success(done)
  } catch {
    toast.error("Couldn't copy. Select the text and copy it by hand.")
  }
}

async function fetchDoi(doi: string): Promise<unknown> {
  // Each segment encoded, the slashes kept: doi.org wants the DOI as a path.
  const path = doi.split("/").map(encodeURIComponent).join("/")
  let res: Response
  try {
    res = await fetch(`https://doi.org/${path}`, {
      headers: { Accept: "application/vnd.citationstyles.csl+json" },
      signal: AbortSignal.timeout(15000),
    })
  } catch (err) {
    throw new Error(
      err instanceof DOMException && err.name === "TimeoutError"
        ? "doi.org took too long to answer. Try again."
        : "Couldn't reach doi.org. Check the connection and try again.",
    )
  }
  if (res.status === 404) throw new Error("doi.org doesn't know this DOI. Check it for typos.")
  if (!res.ok) throw new Error(`doi.org answered with an error (${res.status}). Try again later.`)
  try {
    return await res.json()
  } catch {
    throw new Error("No citation data for this DOI. Fill the fields by hand.")
  }
}

export function CitationFormatter() {
  const uid = useId()
  const [draft, setSource] = useState<Source>(() => emptySource("book"))
  const prefs = useSyncExternalStore(subscribe, readStoredPrefs, () => DEFAULT_PREFS)
  const saved = useSyncExternalStore(subscribe, readRefs, () => NO_REFS)
  // Today is only known in the browser; the server renders an empty date.
  const todayStr = useSyncExternalStore(noSubscribe, today, () => "")
  const [editingId, setEditingId] = useState<string | null>(null)
  const [moreOpen, setMoreOpen] = useState(false)
  const [doiBusy, setDoiBusy] = useState(false)
  const [doiError, setDoiError] = useState<string | null>(null)
  const formTop = useRef<HTMLDivElement>(null)

  // An untouched access date means today.
  const source: Source = draft.accessed ? draft : { ...draft, accessed: todayStr }

  const options: FormatOptions = {
    style: prefs.style === "apa" ? "apa" : prefs.system === "numeric" ? "iso-numeric" : "iso-name-date",
    lang: prefs.lang,
    caps: prefs.caps,
  }

  function setPrefs(patch: Partial<Prefs>) {
    write(PREFS_KEY, { ...prefs, ...patch })
  }

  function setSaved(next: SavedReference[]) {
    write(REFS_KEY, next)
  }

  const set =
    <K extends keyof Source>(key: K) =>
    (value: Source[K]) =>
      setSource((s) => ({ ...s, [key]: value }))

  function setType(type: SourceType) {
    setSource((s) => ({
      ...s,
      type,
      online: type === "web" ? true : s.online,
    }))
  }

  async function fillFromDoi() {
    const doi = normalizeDoi(source.doi)
    if (!doi) {
      setDoiError("That doesn't look like a DOI. It starts with 10., like 10.1037/ppm0000185.")
      return
    }
    setDoiBusy(true)
    setDoiError(null)
    try {
      const filled = sourceFromCsl(await fetchDoi(doi), source)
      if (!filled) throw new Error("No citation data for this DOI. Fill the fields by hand.")
      setSource(filled)
      if (MORE_FIELDS.some((k) => filled[k])) setMoreOpen(true)
      toast.success("Filled from doi.org. Check the fields before you copy.")
    } catch (err) {
      setDoiError(err instanceof Error ? err.message : "Something went wrong. Try again.")
    } finally {
      setDoiBusy(false)
    }
  }

  function saveReference() {
    if (editingId && saved.some((r) => r.id === editingId)) {
      setSaved(saved.map((r) => (r.id === editingId ? { ...r, source } : r)))
      toast.success("Updated in My references")
    } else {
      const id = newId()
      setSaved([...saved, { id, source }])
      setEditingId(id)
      toast.success("Added to My references")
    }
  }

  function startNew() {
    setEditingId(null)
    setSource(emptySource(source.type))
    setDoiError(null)
    formTop.current?.scrollIntoView({ behavior: scrollBehavior(), block: "start" })
  }

  function edit(ref: SavedReference) {
    setEditingId(ref.id)
    setSource(ref.source)
    setMoreOpen(MORE_FIELDS.some((k) => ref.source[k]))
    setDoiError(null)
    formTop.current?.scrollIntoView({ behavior: scrollBehavior(), block: "start" })
  }

  function remove(ref: SavedReference) {
    const before = saved
    setSaved(saved.filter((r) => r.id !== ref.id))
    if (editingId === ref.id) setEditingId(null)
    toast("Removed from My references", {
      action: { label: "Undo", onClick: () => setSaved(before) },
    })
  }

  const rich = formatReference(source, options)
  const missing = missingFields(source)
  const hasTitle = source.title.trim() !== ""
  const editingIndex = saved.findIndex((r) => r.id === editingId)
  const number = editingIndex >= 0 ? editingIndex + 1 : saved.length + 1
  const isEditingSaved = editingIndex >= 0

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:items-start">
      <div ref={formTop} className="grid min-w-0 scroll-mt-4 content-start gap-5">
        <fieldset className="grid min-w-0 gap-1.5">
          <legend className="mb-1.5 text-sm font-medium">Source type</legend>
          <div className="segmented grid w-full grid-cols-3" role="radiogroup" aria-label="Source type">
            {SOURCE_TYPES.map((t) => (
              <button
                key={t.value}
                type="button"
                role="radio"
                aria-checked={source.type === t.value}
                onClick={() => setType(t.value)}
                className={segmentClass(source.type === t.value)}
              >
                {t.label}
              </button>
            ))}
          </div>
        </fieldset>

        {source.type !== "web" && source.type !== "standard" && (
          <div className="grid min-w-0 gap-1.5">
            <label htmlFor={`${uid}-doi`} className="text-sm font-medium">
              DOI <span className="font-normal text-muted-foreground">(optional)</span>
            </label>
            <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
              <Input
                id={`${uid}-doi`}
                value={source.doi}
                onChange={(e) => {
                  set("doi")(e.target.value)
                  setDoiError(null)
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault()
                    void fillFromDoi()
                  }
                }}
                placeholder="10.1037/ppm0000185"
                inputMode="url"
                autoCapitalize="off"
                autoCorrect="off"
                autoComplete="off"
                spellCheck={false}
                aria-invalid={doiError ? true : undefined}
                aria-describedby={`${uid}-doi-note`}
                className="h-10 max-md:h-11"
              />
              <Button
                type="button"
                variant="outline"
                onClick={() => void fillFromDoi()}
                disabled={doiBusy || !source.doi.trim()}
                aria-busy={doiBusy || undefined}
                className="h-10 max-md:h-11 max-md:px-4"
              >
                {doiBusy ? (
                  <>
                    <Loader2Icon className="animate-spin" aria-hidden="true" />
                    Fetching…
                  </>
                ) : (
                  "Fill from DOI"
                )}
              </Button>
            </div>
            <p id={`${uid}-doi-note`} className="text-xs text-muted-foreground" role={doiError ? "alert" : undefined}>
              {doiError ? (
                <span className="text-destructive">{doiError}</span>
              ) : (
                "Fill from DOI asks doi.org for the record, so this one click sends the DOI there. Everything else stays in your browser."
              )}
            </p>
          </div>
        )}

        <CreatorList
          label={source.type === "standard" ? "Standards body" : source.type === "thesis" ? "Author" : "Authors"}
          creators={source.authors}
          onChange={set("authors")}
          hint={
            source.type === "web"
              ? "An organisation can be the author. Leave empty if there's none: the entry then starts with the title."
              : "Full given names, as in the source. An organisation can be the author."
          }
        />

        <Field
          label={source.type === "chapter" ? "Chapter title" : source.type === "web" ? "Page title" : "Title"}
          value={source.title}
          onChange={set("title")}
          autoCapitalize="sentences"
        />

        {source.type === "standard" && (
          <Field
            label="Standard number"
            value={source.standardNumber}
            onChange={set("standardNumber")}
            placeholder="ČSN ISO 690:2022"
            autoCapitalize="characters"
          />
        )}

        {source.type === "chapter" && (
          <>
            <CreatorList label="Editors of the book" creators={source.editors} onChange={set("editors")} optional />
            <Field label="Book title" value={source.container} onChange={set("container")} autoCapitalize="sentences" />
          </>
        )}
        {source.type === "article" && <Field label="Journal" value={source.container} onChange={set("container")} autoCapitalize="words" />}
        {source.type === "web" && (
          <Field
            label="Website name"
            value={source.container}
            onChange={set("container")}
            hint="Left out when it's the same as the author."
            autoCapitalize="words"
          />
        )}

        {source.type === "thesis" && (
          <>
            <fieldset className="grid min-w-0 gap-1.5">
              <legend className="mb-1.5 text-sm font-medium">Kind of thesis</legend>
              <div className="segmented grid w-full grid-cols-3" role="radiogroup" aria-label="Kind of thesis">
                {THESIS_KINDS.map((k) => (
                  <button
                    key={k.value}
                    type="button"
                    role="radio"
                    aria-checked={source.thesisKind === k.value}
                    onClick={() => set("thesisKind")(k.value)}
                    className={segmentClass(source.thesisKind === k.value)}
                  >
                    {k.label}
                  </button>
                ))}
              </div>
            </fieldset>
            <Field
              label="University"
              value={source.university}
              onChange={set("university")}
              placeholder="Vysoká škola chemicko-technologická v Praze"
              autoCapitalize="words"
            />
            <Field
              label="Faculty"
              value={source.faculty}
              onChange={set("faculty")}
              placeholder="Fakulta chemické technologie"
              autoCapitalize="words"
            />
            <fieldset className="grid min-w-0 gap-2">
              <legend className="mb-1 text-sm font-medium">
                Supervisor <span className="font-normal text-muted-foreground">(optional)</span>
              </legend>
              <div className="grid grid-cols-2 gap-2">
                <Field
                  label="Given names"
                  value={source.supervisor.given}
                  onChange={(given) => set("supervisor")({ ...source.supervisor, given })}
                  autoCapitalize="words"
                  spellCheck={false}
                />
                <Field
                  label="Surname"
                  value={source.supervisor.family}
                  onChange={(family) => set("supervisor")({ ...source.supervisor, family })}
                  autoCapitalize="words"
                  spellCheck={false}
                />
              </div>
            </fieldset>
          </>
        )}

        <div className="grid grid-cols-2 gap-3">
          {source.type === "web" ? (
            <Field
              label="Published"
              value={source.date}
              onChange={set("date")}
              placeholder="7. 6. 2016"
              hint="As on the page, or empty."
              className="col-span-2"
            />
          ) : (
            <Field label="Year" value={source.date} onChange={set("date")} inputMode="numeric" placeholder="2024" />
          )}
          {source.type === "thesis" && (
            <Field label="Place" value={source.place} onChange={set("place")} placeholder="Praha" autoCapitalize="words" />
          )}
          {source.type === "article" && (
            <>
              <Field label="Volume" value={source.volume} onChange={set("volume")} inputMode="numeric" />
              <Field label="Issue" value={source.issue} onChange={set("issue")} />
            </>
          )}
          {(source.type === "article" || source.type === "chapter") && (
            <Field label="Pages" value={source.pages} onChange={set("pages")} placeholder="33-42" />
          )}
        </div>

        <MoreFields open={moreOpen} onToggle={() => setMoreOpen(!moreOpen)} summary={moreSummary(source.type)}>
          <Field label="Subtitle" value={source.subtitle} onChange={set("subtitle")} hint="Joined to the title with a colon." />
          {(source.type === "book" || source.type === "chapter" || source.type === "standard") && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Edition" value={source.edition} onChange={set("edition")} placeholder="2" hint="Empty for the first." />
              {source.type !== "standard" && <Field label="Series" value={source.series} onChange={set("series")} />}
            </div>
          )}
          {source.type !== "thesis" && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Place" value={source.place} onChange={set("place")} placeholder="Praha" autoCapitalize="words" />
              <Field label="Publisher" value={source.publisher} onChange={set("publisher")} autoCapitalize="words" />
            </div>
          )}
          {source.type === "article" && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Article number" value={source.articleNumber} onChange={set("articleNumber")} hint="When there are no pages." />
              <Field label="ISSN" value={source.issn} onChange={set("issn")} autoCapitalize="off" spellCheck={false} />
            </div>
          )}
          {(source.type === "book" || source.type === "chapter") && (
            <Field label="ISBN" value={source.isbn} onChange={set("isbn")} placeholder="978-80-…" autoCapitalize="off" spellCheck={false} />
          )}
        </MoreFields>

        {source.type !== "web" && (
          <label className="flex min-h-11 items-center gap-3 text-sm md:min-h-8">
            <input
              type="checkbox"
              checked={source.online}
              onChange={(e) => set("online")(e.target.checked)}
              className="size-5 shrink-0 accent-[var(--color-accent-600)] md:size-4"
            />
            <span>
              Read online
              <span className="block text-xs text-muted-foreground">Adds “Online”, the link and the date you looked at it.</span>
            </span>
          </label>
        )}

        {(source.online || source.type === "web") && (
          <div className="grid min-w-0 gap-5">
            <Field
              label="URL"
              value={source.url}
              onChange={set("url")}
              type="url"
              inputMode="url"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              placeholder="https://…"
              hint={normalizeDoi(source.doi) ? "The DOI link is used instead." : undefined}
            />
            <Field
              label="Accessed"
              value={source.accessed}
              onChange={set("accessed")}
              type="date"
              hint="The day you looked at it; today unless you change it."
              className="sm:max-w-[12rem]"
              inputClassName="dark:[color-scheme:dark]"
            />
          </div>
        )}
      </div>

      <div className="grid min-w-0 content-start gap-6">
        <ResultPanel label="Formatted reference">
          <section className="grid min-w-0 gap-2" aria-labelledby={`${uid}-entry`}>
            <SectionLabel id={`${uid}-entry`}>Reference list entry</SectionLabel>
            {hasTitle ? (
              <p className="text-base leading-relaxed [overflow-wrap:anywhere]">
                <RichText rich={rich} />
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">The entry appears here as you fill in the form, starting with a title.</p>
            )}
            {hasTitle && missing.length > 0 && <p className="text-xs text-muted-foreground">Still missing: {missing.join(", ")}.</p>}
            {options.style === "iso-name-date" && (
              <p className="text-xs text-muted-foreground">
                In the name–date system the year follows the author, and the list is sorted alphabetically.
              </p>
            )}
          </section>

          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              disabled={!hasTitle}
              onClick={() => void copyText(toPlain(rich), toHtml(rich), "Copied with italics")}
              className="h-10 max-md:h-12"
            >
              <Copy />
              Copy
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={!hasTitle}
              onClick={() => void copyText(toPlain(rich), null, "Copied as plain text")}
              className="h-10 max-md:h-12"
            >
              Copy plain text
            </Button>
          </div>

          {hasTitle && (
            <section className="grid min-w-0 gap-2" aria-labelledby={`${uid}-intext`}>
              <SectionLabel id={`${uid}-intext`}>In the text</SectionLabel>
              <dl className="divide-y border-y">
                {options.style === "apa" ? (
                  <>
                    <InTextRow label="Parenthetical" value={inTextNameDate(source, options)} />
                    <InTextRow label="Narrative" value={inTextNameDate(source, options, true)} />
                  </>
                ) : (
                  <>
                    <InTextRow
                      label="Numeric system"
                      hint={isEditingSaved ? "Its number in My references" : "Its number if added next"}
                      value={inTextNumeric(number)}
                    />
                    <InTextRow label="Name–date system" value={inTextNameDate(source, options)} />
                    <InTextRow label="Name–date, in a sentence" value={inTextNameDate(source, options, true)} />
                  </>
                )}
              </dl>
            </section>
          )}

          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" disabled={!hasTitle} onClick={saveReference} className="h-10 max-md:h-12 max-md:flex-1">
              <Plus />
              {isEditingSaved ? "Update in My references" : "Add to My references"}
            </Button>
            {(isEditingSaved || hasTitle) && (
              <Button type="button" variant="ghost" onClick={startNew} className="h-10 max-md:h-12 max-md:flex-1">
                New reference
              </Button>
            )}
          </div>

          {/* Settings come last so on a phone the entry and Copy sit right under the form. */}
          <section className="grid min-w-0 gap-3 border-t pt-5" aria-labelledby={`${uid}-style`}>
            <SectionLabel id={`${uid}-style`}>Style</SectionLabel>
            <StyleControls prefs={prefs} onChange={setPrefs} />
          </section>
        </ResultPanel>

        <MyReferences saved={saved} options={options} editingId={editingId} onEdit={edit} onRemove={remove} onClear={() => setSaved([])} />
      </div>
    </div>
  )
}

function moreSummary(type: SourceType): string {
  if (type === "article") return "Subtitle, article number, ISSN, publisher"
  if (type === "web") return "Subtitle, place, publisher"
  if (type === "thesis") return "Subtitle"
  if (type === "standard") return "Subtitle, edition, place, publisher"
  return "Subtitle, edition, series, place, publisher, ISBN"
}

/* ------------------------------------------------------------ pieces */

function Field({
  label,
  value,
  onChange,
  hint,
  className,
  inputClassName,
  ...input
}: {
  label: string
  value: string
  onChange: (value: string) => void
  hint?: ReactNode
  className?: string
  inputClassName?: string
} & Omit<ComponentProps<"input">, "value" | "onChange" | "className" | "id">) {
  const id = useId()
  return (
    <div className={cn("grid min-w-0 content-start gap-1.5", className)}>
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <Input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete="off"
        aria-describedby={hint ? `${id}-hint` : undefined}
        className={cn("h-10 max-md:h-11", inputClassName)}
        {...input}
      />
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  )
}

function MoreFields({ open, onToggle, summary, children }: { open: boolean; onToggle: () => void; summary: string; children: ReactNode }) {
  const id = useId()
  return (
    <div className="grid min-w-0 gap-4">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={onToggle}
        className="-mx-1.5 flex min-h-11 items-center gap-2 rounded-md px-1.5 text-left text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-8"
      >
        <ChevronDown className={cn("size-4 shrink-0 transition-transform duration-(--duration-enter)", !open && "-rotate-90")} />
        <span className="min-w-0">
          More fields
          <span className="block text-xs font-normal text-muted-foreground">{summary}</span>
        </span>
      </button>
      <Collapse id={id} open={open} className="grid min-w-0 gap-5">
        {children}
      </Collapse>
    </div>
  )
}

/** Authors or editors: people (surname + given names) and organisations, in order. */
function CreatorList({
  label,
  creators,
  onChange,
  hint,
  optional,
}: {
  label: string
  creators: Creator[]
  onChange: (next: Creator[]) => void
  hint?: string
  optional?: boolean
}) {
  const uid = useId()
  const people = creators.some((c) => c.kind === "person")

  function update(i: number, next: Creator) {
    onChange(creators.map((c, j) => (j === i ? next : c)))
  }

  function add(kind: Creator["kind"]) {
    onChange([...creators, kind === "person" ? { kind, family: "", given: "" } : { kind, name: "" }])
    requestAnimationFrame(() => document.getElementById(`${uid}-${creators.length}`)?.focus())
  }

  return (
    <fieldset className="grid min-w-0 gap-2">
      <legend className="mb-1 text-sm font-medium">
        {label}
        {optional && <span className="font-normal text-muted-foreground"> (optional)</span>}
      </legend>
      {people && (
        <div
          aria-hidden
          className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2.75rem] gap-2 text-xs text-muted-foreground md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2.25rem]"
        >
          <span>Surname</span>
          <span>Given names</span>
        </div>
      )}
      {creators.map((c, i) =>
        c.kind === "person" ? (
          <div key={i} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2.75rem] gap-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2.25rem]">
            <Input
              id={`${uid}-${i}`}
              value={c.family}
              onChange={(e) => update(i, { ...c, family: e.target.value })}
              aria-label={`Surname, ${label.toLowerCase()} ${i + 1}`}
              autoCapitalize="words"
              autoComplete="off"
              spellCheck={false}
              className="h-10 max-md:h-11"
            />
            <Input
              value={c.given}
              onChange={(e) => update(i, { ...c, given: e.target.value })}
              aria-label={`Given names, ${label.toLowerCase()} ${i + 1}`}
              autoCapitalize="words"
              autoComplete="off"
              spellCheck={false}
              className="h-10 max-md:h-11"
            />
            <RemoveButton
              label={`Remove ${c.family || c.given || `${label.toLowerCase()} ${i + 1}`}`}
              onClick={() => onChange(creators.filter((_, j) => j !== i))}
            />
          </div>
        ) : (
          <div key={i} className="grid grid-cols-[minmax(0,1fr)_2.75rem] gap-2 md:grid-cols-[minmax(0,1fr)_2.25rem]">
            <Input
              id={`${uid}-${i}`}
              value={c.name}
              onChange={(e) => update(i, { ...c, name: e.target.value })}
              aria-label={`Organisation, ${label.toLowerCase()} ${i + 1}`}
              placeholder="Organisation, e.g. Česká agentura pro standardizaci"
              autoCapitalize="words"
              autoComplete="off"
              className="h-10 max-md:h-11"
            />
            <RemoveButton label={`Remove ${c.name || `organisation ${i + 1}`}`} onClick={() => onChange(creators.filter((_, j) => j !== i))} />
          </div>
        ),
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={() => add("person")} className="max-md:h-11 max-md:px-4">
          <Plus />
          Person
        </Button>
        <Button type="button" variant="outline" onClick={() => add("org")} className="max-md:h-11 max-md:px-4">
          <Plus />
          Organisation
        </Button>
      </div>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      {creatorsOf(creators).length > 5 && label !== "Editors of the book" && (
        <p className="text-xs text-muted-foreground">ČSN ISO 690 lists the first five, then “et al.”; APA lists up to 20.</p>
      )}
    </fieldset>
  )
}

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button type="button" variant="ghost" size="icon" onClick={onClick} aria-label={label} className="size-11 text-muted-foreground md:size-9">
      <X />
    </Button>
  )
}

function StyleControls({ prefs, onChange }: { prefs: Prefs; onChange: (patch: Partial<Prefs>) => void }) {
  return (
    <div className="grid min-w-0 gap-3 sm:grid-cols-2">
      <fieldset className="grid min-w-0 gap-1.5">
        <legend className="mb-1.5 text-sm font-medium">Citation style</legend>
        <div className="segmented grid w-full grid-cols-2" role="radiogroup" aria-label="Citation style">
          {(
            [
              ["iso", "ČSN ISO 690"],
              ["apa", "APA 7"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={prefs.style === value}
              onClick={() => onChange({ style: value })}
              className={segmentClass(prefs.style === value)}
            >
              {label}
            </button>
          ))}
        </div>
      </fieldset>
      {prefs.style === "iso" ? (
        <fieldset className="grid min-w-0 gap-1.5">
          <legend className="mb-1.5 text-sm font-medium">Citing in the text</legend>
          <div className="segmented grid w-full grid-cols-2" role="radiogroup" aria-label="Citing in the text">
            {(
              [
                ["numeric", "Numbers [1]"],
                ["name-date", "Name–date"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={prefs.system === value}
                onClick={() => onChange({ system: value })}
                className={segmentClass(prefs.system === value)}
              >
                {label}
              </button>
            ))}
          </div>
        </fieldset>
      ) : (
        <p className="self-end text-xs text-muted-foreground sm:pb-2">
          APA is written in English: “&”, “n.d.”, initials. Type titles in sentence case.
        </p>
      )}
      {prefs.style === "iso" && (
        <>
          <fieldset className="grid min-w-0 gap-1.5">
            <legend className="mb-1.5 text-sm font-medium">Language of the thesis</legend>
            <div className="segmented grid w-full grid-cols-2" role="radiogroup" aria-label="Language of the thesis">
              {(
                [
                  ["cs", "Czech"],
                  ["en", "English"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={prefs.lang === value}
                  onClick={() => onChange({ lang: value })}
                  className={segmentClass(prefs.lang === value)}
                >
                  {label}
                </button>
              ))}
            </div>
          </fieldset>
          <label className="flex min-h-11 items-center gap-3 self-end text-sm md:min-h-9">
            <input
              type="checkbox"
              checked={prefs.caps}
              onChange={(e) => onChange({ caps: e.target.checked })}
              className="size-5 shrink-0 accent-[var(--color-accent-600)] md:size-4"
            />
            Surnames in capitals (NOVÁK)
          </label>
          <p className="text-xs text-muted-foreground sm:col-span-2">
            {prefs.lang === "cs"
              ? "Connective words in Czech: “a”, “s.”, “roč.”, “Dostupné z”, “[cit. …]”."
              : "Connective words in English: “and”, “pp.”, “vol.”, “Available from”, “[cited …]”."}{" "}
            Six or more authors become the first five and “et al.”, as ČSN ISO 690:2022 has it in both languages.
          </p>
        </>
      )}
    </div>
  )
}

function InTextRow({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2">
      <dt className="shrink-0 text-sm text-muted-foreground">
        {label}
        {hint && <span className="block text-xs">{hint}</span>}
      </dt>
      <dd className="min-w-0 text-right text-sm [overflow-wrap:anywhere]">{value}</dd>
    </div>
  )
}

function RichText({ rich }: { rich: Rich }) {
  return <>{rich.map((run, i) => (run.italic ? <i key={i}>{run.text}</i> : <span key={i}>{run.text}</span>))}</>
}

function MyReferences({
  saved,
  options,
  editingId,
  onEdit,
  onRemove,
  onClear,
}: {
  saved: SavedReference[]
  options: FormatOptions
  editingId: string | null
  onEdit: (ref: SavedReference) => void
  onRemove: (ref: SavedReference) => void
  onClear: () => void
}) {
  const uid = useId()
  const [confirmClear, setConfirmClear] = useState(false)
  const numeric = options.style === "iso-numeric"
  const rows = orderReferences(saved, options)

  useEffect(() => {
    if (!confirmClear) return
    const t = setTimeout(() => setConfirmClear(false), 4000)
    return () => clearTimeout(t)
  }, [confirmClear])

  function copyAll(rich: boolean) {
    const plain = rows.map((r, i) => (numeric ? `[${i + 1}] ` : "") + toPlain(r.rich)).join("\n")
    const html = rows.map((r, i) => `<p>${numeric ? `[${i + 1}] ` : ""}${toHtml(r.rich)}</p>`).join("")
    void copyText(plain, rich ? html : null, rich ? "Copied the list with italics" : "Copied the list as plain text")
  }

  return (
    <section aria-labelledby={`${uid}-title`} className="glass grid min-w-0 content-start gap-4 rounded-xl p-4 sm:p-6">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id={`${uid}-title`} className="text-base font-medium">
          My references
        </h2>
        <span className="text-xs text-muted-foreground tabular">{saved.length}</span>
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          References you add are kept here, on this device only, ready to copy as one list.{" "}
          {numeric ? "Numbered in the order added." : "Sorted alphabetically."}
        </p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">
            Kept on this device only.{" "}
            {numeric
              ? "Numbered in the order you added them, which should match the order you cite them."
              : "Sorted alphabetically, as the name–date system and APA want."}
          </p>
          <ol className="grid min-w-0 divide-y border-y">
            {rows.map(({ item, rich }, i) => (
              <li
                key={item.id}
                className={cn(
                  "grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-2 py-3",
                  editingId === item.id && "bg-muted/40 -mx-2 rounded-lg px-2",
                )}
              >
                <p className="text-sm leading-relaxed [overflow-wrap:anywhere]">
                  {numeric && <span className="tabular text-muted-foreground">[{i + 1}] </span>}
                  <RichText rich={rich} />
                </p>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => onEdit(item)}
                    aria-label={`Edit ${toPlain(rich).slice(0, 60)}`}
                    className="size-11 text-muted-foreground md:size-9"
                  >
                    <Pencil />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => onRemove(item)}
                    aria-label={`Remove ${toPlain(rich).slice(0, 60)}`}
                    className="size-11 text-muted-foreground md:size-9"
                  >
                    <X />
                  </Button>
                </div>
              </li>
            ))}
          </ol>
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
            <Button type="button" onClick={() => copyAll(true)} className="h-10 max-md:h-12">
              <Copy />
              Copy all
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => copyAll(false)}
              aria-label="Copy plain text, all references"
              className="h-10 max-md:h-12"
            >
              Copy plain text
            </Button>
            <Button
              type="button"
              variant={confirmClear ? "destructive" : "ghost"}
              onClick={() => {
                if (confirmClear) {
                  onClear()
                  setConfirmClear(false)
                  toast("Cleared My references")
                } else {
                  setConfirmClear(true)
                }
              }}
              className="col-span-2 h-10 max-md:h-12 sm:ml-auto"
            >
              {confirmClear ? "Tap again to clear all" : "Clear list"}
            </Button>
          </div>
        </>
      )}
    </section>
  )
}
