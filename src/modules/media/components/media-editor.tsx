"use client"

import { useRef, useState, useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { ArrowLeft, ArrowUpRight, Search, Star, StarFill, Trash2 } from "@/components/icons"
import { pendingRemovals } from "@/components/list/pending"
import { NAV_BACK } from "@/components/motion"
import { Field, fieldClass, SaveStatus, Toggle } from "@/components/editor-fields"
import { Button, buttonVariants } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { safeAction } from "@/lib/optimistic"
import { removeWithUndo } from "@/lib/undo-toast"
import { useAutosave } from "@/lib/use-autosave"
import { cn } from "@/lib/utils"
import { datesFor, notesKeepingFinish } from "../lib/dates"
import { mediaProgress, progressLabel } from "../lib/progress"
import {
  inProgressVerb,
  lookupSources,
  MEDIA_CREATOR_MAX,
  MEDIA_NOTES_MAX,
  MEDIA_RATING_MAX,
  MEDIA_TITLE_MAX,
  mediaKindLabels,
  mediaKinds,
  mediaStatuses,
  mediaStatusLabels,
  type MediaCandidate,
  type MediaItem,
  type MediaKind,
  type MediaStatus,
} from "../schema"
import { deleteMedia, lookupMedia, saveMedia, setMediaOnNow } from "../server-actions"
import { Cover } from "./cover"

type Form = {
  kind: MediaKind
  status: MediaStatus
  title: string
  creator: string
  year: string
  coverUrl: string
  rating: number | null
  startedOn: string
  finishedOn: string
  notes: string
  tags: string
  url: string
  currentPage: string
  totalPages: string
  season: string
  episode: string
}

const text = (n: number | null) => (n === null ? "" : String(n))

function toForm(item: MediaItem | null, kind: MediaKind): Form {
  return {
    kind: item?.kind ?? kind,
    status: item?.status ?? "want",
    title: item?.title ?? "",
    creator: item?.creator ?? "",
    year: text(item?.year ?? null),
    coverUrl: item?.coverUrl ?? "",
    rating: item?.rating ?? null,
    startedOn: item?.startedOn ?? "",
    finishedOn: item?.finishedOn ?? "",
    notes: item?.notes ?? "",
    tags: item?.tags.join(", ") ?? "",
    url: item?.url ?? "",
    currentPage: text(item?.currentPage ?? null),
    totalPages: text(item?.totalPages ?? null),
    season: text(item?.season ?? null),
    episode: text(item?.episode ?? null),
  }
}

/** "" → null; anything that isn't a whole number → NaN (the form says so). */
function whole(value: string): number | null {
  const t = value.trim()
  if (!t) return null
  return /^-?\d+$/.test(t) ? Number(t) : NaN
}

function toInput(v: Form) {
  return {
    kind: v.kind,
    status: v.status,
    title: v.title,
    creator: v.creator,
    year: whole(v.year),
    coverUrl: v.coverUrl,
    rating: v.rating,
    startedOn: v.startedOn || null,
    finishedOn: v.finishedOn || null,
    notes: v.notes,
    tags: v.tags,
    url: v.url,
    // Pages belong to books and episodes to series; switching kind drops the other's.
    currentPage: v.kind === "book" ? whole(v.currentPage) : null,
    totalPages: v.kind === "book" ? whole(v.totalPages) : null,
    season: v.kind === "series" ? whole(v.season) : null,
    episode: v.kind === "series" ? whole(v.episode) : null,
  }
}

function problem(v: Form): string | null {
  if (!v.title.trim()) return "Give it a title before it can save."
  const numbers = toInput(v)
  for (const [label, n] of [
    ["The year", numbers.year],
    ["The page", numbers.currentPage],
    ["The page count", numbers.totalPages],
    ["The season", numbers.season],
    ["The episode", numbers.episode],
  ] as const) {
    if (Number.isNaN(n)) return `${label} should be a whole number.`
  }
  if (v.startedOn && v.finishedOn && v.finishedOn < v.startedOn) return "The finish date can't be before the start date."
  return null
}

const creatorLabel: Record<MediaKind, string> = { book: "Author", film: "Director", series: "Created by or network" }

/**
 * One editor for new and existing items, autosaving like goals: created once it
 * has a title, then the URL switches to it in place. A new item starts with a
 * lookup (Open Library, Wikidata, TVmaze) that fills the fields; everything
 * can also be typed. "Show on /now" applies at once.
 */
export function MediaEditor({
  item,
  defaultKind = "book",
  today,
  timezone,
  locale,
}: {
  item: MediaItem | null
  defaultKind?: MediaKind
  /** The viewer's date (YYYY-MM-DD), for the dates a status fills in. */
  today: string
  timezone: string
  locale: string
}) {
  const router = useRouter()
  const idRef = useRef<string | null>(item?.id ?? null)
  const [id, setId] = useState<string | null>(item?.id ?? null)

  const { value, update, status, discard } = useAutosave<Form>({
    initial: toForm(item, defaultKind),
    initialSavedAt: item?.updatedAt ?? null,
    shortcut: true,
    validate: problem,
    save: async (v) => {
      const result = await saveMedia(idRef.current, toInput(v))
      if (!result.ok) return result
      if (!idRef.current) {
        idRef.current = result.id
        setId(result.id)
        window.history.replaceState(null, "", `/app/media/${result.id}`)
      }
      return { ok: true, updatedAt: result.updatedAt }
    },
  })

  function setStatus(next: MediaStatus) {
    if (next === value.status) return
    const was = { startedOn: value.startedOn || null, finishedOn: value.finishedOn || null }
    const dates = datesFor(next, was, today)
    // Starting a finished item again clears its finish: the date stays in the notes.
    const notes = notesKeepingFinish(value.notes, value.kind, was, dates, MEDIA_NOTES_MAX)
    update({ status: next, startedOn: dates.startedOn ?? "", finishedOn: dates.finishedOn ?? "", notes })
    if (notes !== value.notes) toast.info(`The earlier finish date (${was.finishedOn}) is now a line in the notes.`)
  }

  function fill(candidate: MediaCandidate) {
    update({
      title: candidate.title,
      creator: candidate.creator,
      year: text(candidate.year),
      coverUrl: candidate.coverUrl || value.coverUrl,
      url: candidate.url || value.url,
      totalPages: candidate.totalPages !== null ? String(candidate.totalPages) : value.totalPages,
    })
  }

  /** Like a delete from the list: gone at once, with Undo; the write runs when the Undo window ends. */
  function remove() {
    if (!id) return
    const name = value.title.trim() || mediaKindLabels[value.kind].one
    // Back to the view it was in (a finished book to Done), not the default one.
    const list = value.status === "in_progress" ? "/app/media" : `/app/media?view=${value.status}`
    removeWithUndo({
      message: `“${name}” deleted`,
      hide: () => {
        pendingRemovals.add(id)
        router.push(list, { transitionTypes: NAV_BACK })
      },
      restore: () => {
        pendingRemovals.remove(id)
        router.push(`/app/media/${id}`)
      },
      commit: () => {
        // Leaving already saved what was typed; nothing is left to save once it's gone.
        discard()
        return deleteMedia({ id })
      },
    })
  }

  const numbers = toInput(value)
  const progressText = [numbers.currentPage, numbers.totalPages, numbers.season, numbers.episode].some(Number.isNaN)
    ? null
    : progressLabel(mediaProgress(numbers))

  return (
    <article className="mx-auto grid w-full max-w-3xl gap-4">
      {/* The title field is the visible heading; screen readers get a page heading too. */}
      <h1 className="sr-only">Book or film</h1>
      <div className="flex min-h-9 items-center gap-2">
        <Link
          href="/app/media"
          transitionTypes={NAV_BACK}
          className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "-ml-2 text-muted-foreground max-md:h-11")}
        >
          <ArrowLeft />
          Books & films
        </Link>
        <SaveStatus
          status={status}
          idleText="Saves as you type once it has a title"
          timezone={timezone}
          locale={locale}
          className="min-w-0 flex-1"
        />
        {id && (
          <Button variant="ghost" size="icon" className="max-md:size-11" onClick={remove} aria-label="Delete">
            <Trash2 />
          </Button>
        )}
      </div>

      <div className="segmented w-full sm:w-fit" role="radiogroup" aria-label="Kind">
        {mediaKinds.map((k) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={value.kind === k}
            onClick={() => update({ kind: k })}
            className={cn(
              "text-small flex h-11 items-center justify-center rounded-lg px-4 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 max-sm:flex-1 md:h-8",
              value.kind === k && "segment-active text-foreground",
            )}
          >
            {mediaKindLabels[k].one}
          </button>
        ))}
      </div>

      {!id && <Lookup key={value.kind} kind={value.kind} onPick={fill} />}

      <div className="glass grid gap-4 rounded-xl p-4 md:p-6">
        <div className="flex items-start gap-4">
          <Cover src={value.coverUrl} kind={value.kind} className="w-20 sm:w-24" />
          <div className="grid min-w-0 flex-1 gap-3">
            <label htmlFor="media-title" className="sr-only">
              Title
            </label>
            <textarea
              id="media-title"
              value={value.title}
              onChange={(e) => update({ title: e.target.value.replace(/\n/g, " ") })}
              placeholder={value.kind === "book" ? "Book title" : value.kind === "film" ? "Film title" : "Series title"}
              maxLength={MEDIA_TITLE_MAX}
              rows={1}
              autoComplete="off"
              className="field-sizing-content w-full resize-none bg-transparent font-display text-2xl leading-tight font-bold tracking-tight outline-none placeholder:text-muted-foreground/80"
            />
            <div className="grid grid-cols-[minmax(0,1fr)_5.5rem] gap-3">
              <Field label={creatorLabel[value.kind]}>
                {(fid) => (
                  <input
                    id={fid}
                    value={value.creator}
                    onChange={(e) => update({ creator: e.target.value })}
                    maxLength={MEDIA_CREATOR_MAX}
                    autoComplete="off"
                    className={fieldClass}
                  />
                )}
              </Field>
              <Field label="Year">
                {(fid) => (
                  <input
                    id={fid}
                    inputMode="numeric"
                    value={value.year}
                    onChange={(e) => update({ year: e.target.value })}
                    maxLength={5}
                    autoComplete="off"
                    className={cn(fieldClass, "tabular-nums")}
                  />
                )}
              </Field>
            </div>
          </div>
        </div>

        <fieldset className="grid gap-1.5">
          <legend className="text-small mb-1.5 text-muted-foreground">Status</legend>
          <div className="segmented w-full sm:w-fit" role="radiogroup" aria-label="Status">
            {mediaStatuses.map((s) => (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={value.status === s}
                onClick={() => setStatus(s)}
                className={cn(
                  "text-small flex h-11 items-center justify-center rounded-lg px-3 whitespace-nowrap text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 max-sm:flex-1 max-sm:px-1 md:h-8",
                  value.status === s && "segment-active text-foreground",
                )}
              >
                {s === "in_progress" ? inProgressVerb(value.kind) : mediaStatusLabels[s]}
              </button>
            ))}
          </div>
        </fieldset>

        {value.kind === "book" && (
          <div className="grid grid-cols-2 gap-3 sm:max-w-sm">
            <Field label="Current page">
              {(fid) => (
                <input
                  id={fid}
                  inputMode="numeric"
                  value={value.currentPage}
                  onChange={(e) => update({ currentPage: e.target.value })}
                  autoComplete="off"
                  className={cn(fieldClass, "tabular-nums")}
                />
              )}
            </Field>
            <Field label="Pages">
              {(fid) => (
                <input
                  id={fid}
                  inputMode="numeric"
                  value={value.totalPages}
                  onChange={(e) => update({ totalPages: e.target.value })}
                  autoComplete="off"
                  className={cn(fieldClass, "tabular-nums")}
                />
              )}
            </Field>
          </div>
        )}
        {value.kind === "series" && (
          <div className="grid grid-cols-2 gap-3 sm:max-w-sm">
            <Field label="Season">
              {(fid) => (
                <input
                  id={fid}
                  inputMode="numeric"
                  value={value.season}
                  onChange={(e) => update({ season: e.target.value })}
                  autoComplete="off"
                  className={cn(fieldClass, "tabular-nums")}
                />
              )}
            </Field>
            <Field label="Episode">
              {(fid) => (
                <input
                  id={fid}
                  inputMode="numeric"
                  value={value.episode}
                  onChange={(e) => update({ episode: e.target.value })}
                  autoComplete="off"
                  className={cn(fieldClass, "tabular-nums")}
                />
              )}
            </Field>
          </div>
        )}
        {progressText && value.kind !== "film" && (
          <p className="text-caption -mt-2 text-muted-foreground tabular-nums">{progressText}</p>
        )}

        <Rating value={value.rating} onChange={(rating) => update({ rating })} />

        <div className="grid grid-cols-2 gap-3 sm:max-w-sm">
          <Field label="Started">
            {(fid) => (
              <input
                id={fid}
                type="date"
                value={value.startedOn}
                onChange={(e) => update({ startedOn: e.target.value })}
                className={cn(fieldClass, "tabular-nums")}
              />
            )}
          </Field>
          <Field label="Finished">
            {(fid) => (
              <input
                id={fid}
                type="date"
                value={value.finishedOn}
                onChange={(e) => update({ finishedOn: e.target.value })}
                className={cn(fieldClass, "tabular-nums")}
              />
            )}
          </Field>
        </div>

        <Field label="Notes" hint="What you thought: a line, a quote, a short review. Private.">
          {(fid) => (
            <textarea
              id={fid}
              value={value.notes}
              onChange={(e) => update({ notes: e.target.value })}
              maxLength={MEDIA_NOTES_MAX}
              rows={3}
              className={cn(fieldClass, "field-sizing-content h-auto min-h-20 resize-none py-2 leading-6")}
            />
          )}
        </Field>
        <Field label="Tags" hint="Comma or space separated, e.g. sci-fi, re-read.">
          {(fid) => (
            <input
              id={fid}
              value={value.tags}
              onChange={(e) => update({ tags: e.target.value })}
              autoComplete="off"
              className={fieldClass}
            />
          )}
        </Field>
        <Field label="Link" hint="Goodreads, IMDb, ČSFD, Open Library…">
          {(fid) => (
            <div className="flex gap-2">
              <input
                id={fid}
                type="url"
                inputMode="url"
                value={value.url}
                onChange={(e) => update({ url: e.target.value })}
                placeholder="https://"
                autoComplete="off"
                className={fieldClass}
              />
              {/^https?:\/\//.test(value.url) && (
                <a
                  href={value.url}
                  target="_blank"
                  rel="noreferrer"
                  aria-label="Open the link (in a new tab)"
                  className={cn(buttonVariants({ variant: "outline", size: "icon" }), "size-11 shrink-0 md:size-8")}
                >
                  <ArrowUpRight />
                </a>
              )}
            </div>
          )}
        </Field>
        <Field label="Cover image" hint="An https:// image address. Filled in by the lookup when there is one.">
          {(fid) => (
            <input
              id={fid}
              type="url"
              inputMode="url"
              value={value.coverUrl}
              onChange={(e) => update({ coverUrl: e.target.value })}
              placeholder="https://"
              autoComplete="off"
              className={fieldClass}
            />
          )}
        </Field>
      </div>

      {id && <NowCard key={id} id={id} initial={item?.showOnNow ?? true} status={value.status} kind={value.kind} />}
    </article>
  )
}

function Rating({ value, onChange }: { value: number | null; onChange: (rating: number | null) => void }) {
  return (
    <fieldset className="grid gap-1.5">
      <legend className="text-small mb-1.5 text-muted-foreground">Your rating</legend>
      <div className="flex items-center gap-1" role="radiogroup" aria-label="Your rating">
        {Array.from({ length: MEDIA_RATING_MAX }, (_, i) => i + 1).map((n) => {
          const on = value !== null && n <= value
          const Icon = on ? StarFill : Star
          return (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={value === n}
              aria-label={`${n} of ${MEDIA_RATING_MAX}`}
              onClick={() => onChange(value === n ? null : n)}
              className={cn(
                "-m-0.5 flex size-11 items-center justify-center rounded-lg outline-none hover:bg-track focus-visible:ring-3 focus-visible:ring-ring/50 md:size-9",
                on ? "text-text-accent" : "text-muted-foreground/80",
              )}
            >
              <Icon className="size-6 md:size-5" />
            </button>
          )
        })}
        {value !== null && (
          <span className="text-caption ml-2 text-muted-foreground">Tap the same star again to clear</span>
        )}
      </div>
    </fieldset>
  )
}

/** "Find a book": a server-side lookup; picking a match fills the fields below. */
function Lookup({ kind, onPick }: { kind: MediaKind; onPick: (candidate: MediaCandidate) => void }) {
  const [query, setQuery] = useState("")
  const [results, setResults] = useState<MediaCandidate[] | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const source = lookupSources[kind]
  const noun = mediaKindLabels[kind].one.toLowerCase()

  function find(e: React.FormEvent) {
    e.preventDefault()
    const q = query.trim()
    if (q.length < 2) return setMessage("Type at least two letters of the title.")
    startTransition(async () => {
      const result = await safeAction(() => lookupMedia({ kind, query: q }))
      if (!result.ok) {
        setResults(null)
        return setMessage(result.error)
      }
      setResults(result.results)
      setMessage(
        result.unavailable
          ? `${source.name} didn't answer. Type the details below instead.`
          : result.results.length === 0
            ? `Nothing found on ${source.name}. Try fewer words, or type the details below.`
            : null,
      )
    })
  }

  return (
    <section aria-labelledby="media-lookup" className="glass grid gap-3 rounded-xl p-4 md:p-6">
      <div className="grid gap-0.5">
        <h2 id="media-lookup" className="text-card-title">
          Find a {noun}
        </h2>
        <p className="text-caption text-muted-foreground">
          Search {source.name}
          {kind === "film" ? " for the year and director (no posters there: paste a cover below if you like)" : ""}, or skip this and
          type the details yourself.
        </p>
      </div>
      <form onSubmit={find} className="flex gap-2" role="search">
        <label htmlFor="media-lookup-q" className="sr-only">
          Title to look up
        </label>
        <Input
          id="media-lookup-q"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={kind === "book" ? "e.g. Dune" : kind === "film" ? "e.g. Inception" : "e.g. Severance"}
          maxLength={200}
          autoComplete="off"
          autoFocus
          className="h-11 md:h-9"
        />
        <Button type="submit" disabled={pending} className="h-11 md:h-9">
          <Search />
          Find
        </Button>
      </form>
      {message && (
        <p role="status" className="text-caption text-muted-foreground">
          {message}
        </p>
      )}
      {results && results.length > 0 && (
        <>
          <ul className="grid gap-1" aria-label={`Matches on ${source.name}`}>
            {results.map((r) => (
              <li key={r.key}>
                <button
                  type="button"
                  onClick={() => {
                    setPicked(r.key)
                    onPick(r)
                  }}
                  aria-pressed={picked === r.key}
                  className={cn(
                    "-mx-2 flex w-[calc(100%+1rem)] items-center gap-3 rounded-lg px-2 py-1.5 text-left outline-none hover:bg-track focus-visible:ring-3 focus-visible:ring-ring/50",
                    picked === r.key && "bg-track",
                  )}
                >
                  <Cover src={r.coverUrl} kind={kind} className="w-10" />
                  <span className="grid min-w-0">
                    <span className="text-body-strong truncate">{r.title}</span>
                    <span className="text-caption truncate text-muted-foreground">
                      {[r.creator, r.year, r.totalPages ? `${r.totalPages} pages` : null].filter(Boolean).join(" · ") || "No details"}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <p className="text-micro text-muted-foreground">
            From{" "}
            <a href={source.href} target="_blank" rel="noreferrer" className="underline-offset-4 hover:underline">
              {source.name}
            </a>
            {source.licence ? ` (${source.licence})` : ""}.
          </p>
        </>
      )}
    </section>
  )
}

/** "Show on /now": on by default; only in-progress items are listed there. */
function NowCard({ id, initial, status, kind }: { id: string; initial: boolean; status: MediaStatus; kind: MediaKind }) {
  const [on, setOn] = useState(initial)
  const [pending, startTransition] = useTransition()
  // The switch follows a change made elsewhere (MCP, the list) that comes back with the page.
  const [seen, setSeen] = useState(initial)
  if (initial !== seen) {
    setSeen(initial)
    setOn(initial)
  }

  function change(next: boolean) {
    setOn(next)
    startTransition(async () => {
      const result = await safeAction(() => setMediaOnNow({ id, value: next }))
      if (!result.ok) {
        setOn(!next)
        toast.error(result.error)
        return
      }
      toast.success(next ? "Shown on /now while in progress" : "Hidden from /now")
    })
  }

  const verb = kind === "book" ? "reading" : "watching"
  const note = !on
    ? "Hidden. It stays off your public /now page even while you're on it."
    : status === "in_progress"
      ? `Listed under “${inProgressVerb(kind)} now” on /now: cover, title and ${kind === "book" ? "author" : "director"}. Never your notes or rating.`
      : `Shows on /now once you start ${verb} it: cover, title and ${kind === "book" ? "author" : "director"} only.`

  return (
    <section aria-labelledby="media-now" className="glass grid gap-3 rounded-xl p-4 md:p-6">
      <div className="flex items-center justify-between gap-2">
        <h2 id="media-now" className="text-card-title">
          On your site
        </h2>
        <a
          href="/now"
          target="_blank"
          rel="noreferrer"
          className="text-meta -my-2 flex min-h-11 items-center gap-1 rounded-lg px-2 text-text-accent outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-0"
        >
          Open /now
          <ArrowUpRight className="size-3.5" />
          <span className="sr-only">(opens in a new tab)</span>
        </a>
      </div>
      <Toggle checked={on} onChange={change} disabled={pending} label="Show on /now" description={note} />
    </section>
  )
}
