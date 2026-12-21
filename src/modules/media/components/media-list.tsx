"use client"

import { useState, useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { CheckCircle, Hourglass, MoreHorizontal, Play, Plus, Trash2, X } from "@/components/icons"
import { NAV_FORWARD } from "@/components/motion"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { removeWithUndo } from "@/lib/undo-toast"
import { cn } from "@/lib/utils"
import { countLine, groupByYear, mediaProgress, nextEpisode, progressLabel, stars } from "../lib/progress"
import { inProgressVerb, mediaKindLabels, mediaStatusLabels, type MediaItem, type MediaStatus, type MediaYearCount } from "../schema"
import { deleteMedia, setMediaProgress, setMediaStatus } from "../server-actions"
import { Cover } from "./cover"

/**
 * One view of the list (in progress, want, done, dropped) as cards. Done is
 * grouped by the year things were finished, each year with its tally. Status
 * moves and deletes apply on the spot and roll back when they fail.
 */
export function MediaList({
  items: initial,
  grouped,
  years,
  locale,
}: {
  items: MediaItem[]
  /** Done: group by finish year with `years`' counts. */
  grouped: boolean
  years: MediaYearCount[]
  locale: string
}) {
  const [items, setItems] = useState(initial)
  // New data from the server (after a save elsewhere) replaces the local copy.
  const [synced, setSynced] = useState(initial)
  if (initial !== synced) {
    setSynced(initial)
    setItems(initial)
  }

  const replace = (item: MediaItem) => setItems((all) => all.map((i) => (i.id === item.id ? item : i)))
  // Moved to another view: it leaves this one.
  const leave = (id: string) => setItems((all) => all.filter((i) => i.id !== id))

  function remove(item: MediaItem) {
    const before = items
    removeWithUndo({
      message: `“${item.title}” deleted`,
      hide: () => leave(item.id),
      restore: () => setItems(before),
      commit: () => deleteMedia({ id: item.id }),
    })
  }

  const card = (item: MediaItem) => (
    <li key={item.id}>
      <MediaCard
        item={item}
        locale={locale}
        onChange={(next) => (next.status === item.status ? replace(next) : leave(next.id))}
        onDelete={() => remove(item)}
      />
    </li>
  )

  if (!grouped) return <ul className="grid gap-3 md:grid-cols-2">{items.map(card)}</ul>

  return (
    <div className="grid gap-6">
      {groupByYear(items).map((group) => {
        const count = group.year === null ? null : years.find((y) => y.year === group.year)
        return (
          <section key={group.year ?? "undated"} aria-labelledby={`media-year-${group.year ?? "undated"}`} className="grid gap-3">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
              <h2 id={`media-year-${group.year ?? "undated"}`} className="text-heading font-display tabular-nums">
                {group.year ?? "No finish date"}
              </h2>
              {count && <p className="text-meta text-muted-foreground tabular-nums">{countLine(count)}</p>}
            </div>
            <ul className="grid gap-3 md:grid-cols-2">{group.items.map(card)}</ul>
          </section>
        )
      })}
    </div>
  )
}

function formatDay(iso: string, locale: string) {
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`))
}

function MediaCard({
  item,
  locale,
  onChange,
  onDelete,
}: {
  item: MediaItem
  locale: string
  onChange: (item: MediaItem) => void
  onDelete: () => void
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const progress = item.status === "in_progress" ? mediaProgress(item) : null
  const label = progressLabel(progress)
  const kind = mediaKindLabels[item.kind].one
  const byline = [item.creator, item.year !== null ? String(item.year) : ""].filter(Boolean).join(" · ")

  function move(status: MediaStatus, message: string) {
    startTransition(async () => {
      const result = await setMediaStatus({ id: item.id, status })
      if (!result.ok) return void toast.error(result.error)
      onChange(result.item)
      toast.success(message, {
        action:
          status === "done"
            ? { label: "Rate it", onClick: () => router.push(`/app/media/${item.id}`) }
            : undefined,
      })
    })
  }

  function nextEp() {
    const next = nextEpisode(item)
    startTransition(async () => {
      const result = await setMediaProgress({ id: item.id, ...next })
      if (!result.ok) return void toast.error(result.error)
      onChange(result.item)
    })
  }

  const meta =
    item.status === "done" && item.finishedOn
      ? `Finished ${formatDay(item.finishedOn, locale)}`
      : item.status === "in_progress" && item.startedOn
        ? `Since ${formatDay(item.startedOn, locale)}`
        : null

  return (
    <article className={cn("glass flex h-full gap-3 rounded-xl p-3", item.status === "dropped" && "opacity-80")}>
      <Link
        href={`/app/media/${item.id}`}
        transitionTypes={NAV_FORWARD}
        tabIndex={-1}
        aria-hidden
        className="self-start"
      >
        <Cover src={item.coverUrl} kind={item.kind} className="w-14" />
      </Link>
      <div className="grid min-w-0 flex-1 content-start gap-1">
        <div className="flex items-start gap-1">
          <h3 className="text-card-title min-w-0 flex-1 break-words">
            <Link
              href={`/app/media/${item.id}`}
              transitionTypes={NAV_FORWARD}
              className="rounded outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              {item.title}
            </Link>
          </h3>
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={`Options for ${item.title}`}
              disabled={pending}
              className="-my-2.5 -mr-2 flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground outline-none hover:bg-track hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <MoreHorizontal className="size-5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="glass glass-menu w-52">
              {item.status !== "in_progress" && item.status !== "done" && (
                <DropdownMenuItem onClick={() => move("in_progress", `${inProgressVerb(item.kind)} “${item.title}”`)}>
                  <Play />
                  Start {item.kind === "book" ? "reading" : "watching"}
                </DropdownMenuItem>
              )}
              {item.status !== "done" && (
                <DropdownMenuItem onClick={() => move("done", "Marked done")}>
                  <CheckCircle />
                  Mark done
                </DropdownMenuItem>
              )}
              {item.status !== "want" && (
                <DropdownMenuItem onClick={() => move("want", "Back on the want list")}>
                  <Hourglass />
                  Back to want
                </DropdownMenuItem>
              )}
              {item.status === "in_progress" && (
                <DropdownMenuItem onClick={() => move("dropped", "Dropped")}>
                  <X />
                  Drop
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={onDelete}>
                <Trash2 />
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {byline && <p className="text-meta -mt-1 truncate text-muted-foreground">{byline}</p>}
        <p className="text-caption flex flex-wrap items-center gap-x-2 text-muted-foreground tabular-nums">
          <span className="text-micro rounded-full bg-track px-2 py-0.5">{kind}</span>
          {item.status === "dropped" && <span>{mediaStatusLabels.dropped}</span>}
          {item.rating !== null && (
            <span className="text-text-accent" aria-label={`Rated ${item.rating} of 5`}>
              {stars(item.rating)}
            </span>
          )}
          {meta && <span>{meta}</span>}
        </p>
        {progress?.kind === "pages" && progress.ratio !== null && (
          <div
            role="progressbar"
            aria-label={`${item.title}, pages read`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress.ratio * 100)}
            className="mt-1 h-1.5 overflow-hidden rounded-full bg-track"
          >
            <div className="h-full rounded-full bg-primary" style={{ width: `${progress.ratio * 100}%` }} />
          </div>
        )}
        {(label || item.kind === "series") && item.status === "in_progress" && (
          <div className="flex min-h-11 items-center gap-2 md:min-h-8">
            <span className="text-caption min-w-0 flex-1 text-muted-foreground tabular-nums">{label ?? "No episode logged yet"}</span>
            {item.kind === "series" && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={nextEp}
                disabled={pending}
                aria-label={`Watched the next episode of ${item.title}`}
                className="h-11 md:h-8"
              >
                <Plus />
                Episode
              </Button>
            )}
          </div>
        )}
      </div>
    </article>
  )
}
