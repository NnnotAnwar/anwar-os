"use client"

import Link from "next/link"
import { useRef, useState, type ComponentType, type PointerEvent } from "react"
import { toast } from "sonner"
import {
  ArrowBendUpRight,
  CalendarPlus,
  ExternalLink,
  Lightbulb,
  LinkIcon,
  ListChecks,
  Loader2Icon,
  NotebookPen,
  Paperclip,
  Trash2,
} from "@/components/icons"
import { haptic, useWebApp } from "@/components/telegram/web-app"
import { safeAction } from "@/lib/optimistic"
import { formatRelative } from "@/lib/time"
import { removeWithUndo } from "@/lib/undo-toast"
import { cn } from "@/lib/utils"
import { hostOf } from "@/modules/inbox/lib/extract"
import { outcomeLabels, outcomeModules, sourceLabels, type InboxItem, type InboxOutcome } from "@/modules/inbox/schema"
import { deleteInboxItem, processInboxItem, unprocessInboxItem } from "@/modules/inbox/server-actions"
import { likelyOutcome, nextAfter, skipFrom, swipeThreshold, swipeVerdict } from "../_lib/triage"

type Choice = InboxOutcome | "delete"

const CHOICES: { key: Choice; icon: ComponentType<{ className?: string }> }[] = [
  { key: "task", icon: ListChecks },
  { key: "note", icon: NotebookPen },
  { key: "link", icon: LinkIcon },
  { key: "idea", icon: Lightbulb },
  { key: "event", icon: CalendarPlus },
  { key: "delete", icon: Trash2 },
]

const label = (choice: Choice) => (choice === "delete" ? "Delete" : outcomeLabels[choice])

/** How long a card takes to fly off (none with reduced motion). */
const LEAVE_MS = 180

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches

/** A pointer that went down on the card, until it's clear whether it swipes or scrolls. */
type Gesture = { id: number; x: number; y: number; horizontal: boolean | null; moved: boolean }

/**
 * Inbox triage in the Mini App: the oldest unprocessed item as one card, and
 * a button for every destination (Task, Note, Link, Idea, Event), Delete and
 * Skip. Filing goes through the inbox module's server actions (the same
 * process/unprocess/delete as /app/inbox), with Undo in the toast. Swipes are
 * shortcuts: right files it where it most likely goes (the highlighted
 * button), left deletes it (with Undo).
 */
export function InboxTriage({ items, total, now, locale }: { items: InboxItem[]; total: number; now: string; locale: string }) {
  const app = useWebApp()
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set())
  const [currentId, setCurrentId] = useState<string | null>(null)
  const [busy, setBusy] = useState<Choice | null>(null)
  const [drag, setDrag] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [leaving, setLeaving] = useState<{ id: string; dir: "left" | "right" } | null>(null)
  /** The card's width when the drag began (the swipe threshold is a share of it). */
  const [width, setWidth] = useState(320)
  const gesture = useRef<Gesture | null>(null)
  /** Set by a drag, so the click that ends it doesn't open the link it started on. */
  const swiped = useRef(false)

  const visible = items.filter((i) => !hidden.has(i.id))
  const current = visible.find((i) => i.id === currentId) ?? visible[0] ?? null
  const position = current ? visible.indexOf(current) : -1
  const likely = current ? likelyOutcome(current) : "task"
  // Items past the first page: they come in after these are done.
  const later = Math.max(0, total - items.length)

  const setHide = (id: string, value: boolean) =>
    setHidden((prev) => {
      const next = new Set(prev)
      if (value) next.add(id)
      else next.delete(id)
      return next
    })

  async function leave(id: string, dir: "left" | "right") {
    if (!reducedMotion()) {
      setLeaving({ id, dir })
      await new Promise((r) => setTimeout(r, LEAVE_MS))
    }
    setLeaving(null)
    setDrag(0)
  }

  /** Opens an anwar.os page: the system browser inside Telegram, a new tab elsewhere. */
  function open(href: string) {
    const url = new URL(href, window.location.origin).toString()
    if (app) app.openLink(url)
    else window.open(url, "_blank", "noopener")
  }

  async function choose(choice: Choice) {
    if (!current || busy) return
    const item = current
    const next = nextAfter(
      visible.map((i) => i.id),
      item.id,
    )

    if (choice === "delete") {
      haptic("medium")
      await leave(item.id, "left")
      setCurrentId(next)
      removeWithUndo({
        message: "Deleted from inbox",
        hide: () => setHide(item.id, true),
        restore: () => {
          setHide(item.id, false)
          setCurrentId(item.id)
        },
        commit: () => deleteInboxItem({ id: item.id }),
      })
      return
    }

    if (choice === "link" && !item.url) {
      haptic("error")
      setDrag(0)
      toast.error("There's no link in this item. Make it a note instead.")
      return
    }

    setBusy(choice)
    const result = await processInboxItem({ id: item.id, as: choice }).catch(() => ({
      ok: false as const,
      error: "That item wasn't processed. Check your connection and try again.",
    }))
    setBusy(null)
    if (!result.ok) {
      haptic("error")
      setDrag(0)
      toast.error(result.error)
      return
    }
    haptic("success")
    await leave(item.id, "right")
    setHide(item.id, true)
    setCurrentId(next)
    const { href, title, outcome } = result.value
    toast.success(`Added to ${outcomeModules[outcome].name}`, {
      description: title ? (
        <button type="button" onClick={() => open(href)} className="text-left underline underline-offset-4">
          Open “{title.slice(0, 60)}”
        </button>
      ) : undefined,
      action: {
        label: "Undo",
        onClick: () => {
          setHide(item.id, false)
          setCurrentId(item.id)
          void safeAction(() => unprocessInboxItem({ id: item.id })).then((r) => {
            if (r.ok) return
            // Still processed: it leaves the queue again instead of waiting there as if sorted out.
            setHide(item.id, true)
            setCurrentId(next)
            toast.error(r.error)
          })
        },
      },
    })
  }

  function skip() {
    if (!current || busy) return
    const next = skipFrom(
      visible.map((i) => i.id),
      current.id,
    )
    if (!next) return
    haptic("select")
    setDrag(0)
    setCurrentId(next)
  }

  // --- swipe ---------------------------------------------------------------------

  function onPointerDown(event: PointerEvent<HTMLElement>) {
    if (busy || leaving || (event.pointerType === "mouse" && event.button !== 0)) return
    gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, horizontal: null, moved: false }
    swiped.current = false
    setWidth(event.currentTarget.offsetWidth || 320)
  }

  function onPointerMove(event: PointerEvent<HTMLElement>) {
    const g = gesture.current
    if (!g || g.id !== event.pointerId) return
    const dx = event.clientX - g.x
    const dy = event.clientY - g.y
    if (g.horizontal === null) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return
      // Mostly sideways: a swipe (the card follows). Mostly up or down: the page scrolls.
      g.horizontal = Math.abs(dx) > Math.abs(dy)
      if (!g.horizontal) {
        gesture.current = null
        return
      }
      event.currentTarget.setPointerCapture(event.pointerId)
      setDragging(true)
    }
    g.moved = true
    setDrag(dx)
  }

  function onPointerEnd(event: PointerEvent<HTMLElement>) {
    const g = gesture.current
    if (!g || g.id !== event.pointerId) return
    gesture.current = null
    setDragging(false)
    if (!g.horizontal) return
    swiped.current = g.moved
    const verdict = event.type === "pointerup" ? swipeVerdict(event.clientX - g.x, width) : null
    if (verdict === "right") void choose(likely)
    else if (verdict === "left") void choose("delete")
    else setDrag(0)
  }

  if (!current) {
    return (
      <div className="glass grid justify-items-center gap-2 rounded-xl px-6 py-10 text-center">
        <p className="text-card-title">Inbox zero</p>
        <p className="text-small max-w-xs text-muted-foreground">
          Nothing waiting. Send osbot anything to capture it, and sort it here later.
        </p>
        <div className="mt-2 flex flex-wrap justify-center gap-2">
          <Link
            href="/tg/today"
            replace
            className="text-small inline-flex h-11 items-center rounded-lg px-3 text-text-accent outline-none hover:underline underline-offset-4 focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            Back to Today
          </Link>
          <Link
            href="/tg/note"
            replace
            className="text-small inline-flex h-11 items-center rounded-lg px-3 text-text-accent outline-none hover:underline underline-offset-4 focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            Write a quick note
          </Link>
        </div>
      </div>
    )
  }

  const nowDate = new Date(now)
  const isLeaving = leaving?.id === current.id
  const pull = Math.min(1, Math.abs(drag) / swipeThreshold(width))
  const offset = isLeaving ? (leaving.dir === "right" ? "110%" : "-110%") : `${drag}px`
  // A slight tilt while dragging, none with reduced motion.
  const tilt = isLeaving || !drag || reducedMotion() ? 0 : drag / 40

  return (
    <section aria-label="Sort the inbox" className="grid gap-3">
      <p className="text-eyebrow flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-text-accent" aria-live="polite">
        <span className="tabular-nums">
          {position + 1} of {visible.length}
          {later > 0 && <span className="text-muted-foreground"> (+{later} later)</span>}
        </span>
        <span className="text-muted-foreground normal-case tracking-normal">
          · {formatRelative(new Date(current.createdAt), nowDate, locale)}
          {sourceLabels[current.source] && ` · ${sourceLabels[current.source]}`}
        </span>
      </p>

      <div className="relative">
        {/* What letting go does, revealed under the card as it moves. */}
        <div aria-hidden className="absolute inset-0 flex items-center justify-between rounded-xl px-5" style={{ opacity: dragging || drag ? pull : 0 }}>
          <span className={cn("text-body-strong flex items-center gap-1.5 text-text-accent", drag <= 0 && "invisible")}>
            {label(likely)}
            <ArrowBendUpRight className="size-4" />
          </span>
          <span className={cn("text-body-strong flex items-center gap-1.5 text-destructive", drag >= 0 && "invisible")}>
            <Trash2 className="size-4" />
            Delete
          </span>
        </div>
        <article
          key={current.id}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          onPointerCancel={onPointerEnd}
          onClickCapture={(event) => {
            // A drag that started on the link isn't a tap on it.
            if (!swiped.current) return
            swiped.current = false
            event.preventDefault()
          }}
          style={{ transform: `translateX(${offset}) rotate(${tilt}deg)` }}
          className={cn(
            "glass relative grid touch-pan-y gap-3 rounded-xl p-4 select-none [--glass-shadow:var(--shadow-glass-lg)]",
            !dragging && "transition-[transform,opacity] duration-200 ease-out motion-reduce:transition-none",
            isLeaving && "opacity-0",
            busy && "opacity-70",
          )}
        >
          <p className="text-card-title max-h-[40svh] overflow-y-auto font-display leading-snug break-words whitespace-pre-wrap">
            {current.text || (current.url ? hostOf(current.url) : "")}
          </p>
          {current.url && (
            <a
              href={current.url}
              target="_blank"
              rel="noreferrer"
              onClick={(event) => {
                if (!app || event.defaultPrevented) return
                event.preventDefault()
                app.openLink(current.url!)
              }}
              className="text-small flex h-9 w-fit max-w-full items-center gap-1.5 rounded-lg bg-track px-2.5 text-text-accent outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <LinkIcon className="size-3.5 shrink-0" />
              <span className="truncate">{hostOf(current.url)}</span>
              <ExternalLink className="size-3 shrink-0 opacity-70" />
            </a>
          )}
          {current.files.length > 0 && (
            // Names only: the files open in the full app (Files), not inside Telegram.
            <p className="text-meta flex min-w-0 items-center gap-1.5 text-muted-foreground">
              <Paperclip className="size-3.5 shrink-0" />
              <span className="truncate">{current.files.map((f) => f.name).join(", ")}</span>
            </p>
          )}
        </article>
      </div>

      <p className="text-caption px-1 text-muted-foreground">
        Swipe right for {label(likely)}, left to delete. Or tap where it goes:
      </p>

      <div role="group" aria-label="Turn it into" className="grid grid-cols-3 gap-2">
        {CHOICES.map((c) => {
          const noLink = c.key === "link" && !current.url
          const suggested = c.key === likely
          return (
            <button
              key={c.key}
              type="button"
              onClick={() => void choose(c.key)}
              disabled={noLink || (busy !== null && busy !== c.key)}
              aria-busy={busy === c.key || undefined}
              title={noLink ? "No link in this item" : undefined}
              className={cn(
                "press glass grid h-16 place-items-center content-center gap-1 rounded-xl outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-45",
                suggested && "bg-accent-500/12 text-text-accent ring-1 ring-accent-500",
                c.key === "delete" && "text-destructive",
              )}
            >
              {busy === c.key ? <Loader2Icon className="size-5 animate-spin motion-reduce:animate-none" /> : <c.icon className="size-5" />}
              <span className="text-small font-semibold">{label(c.key)}</span>
            </button>
          )
        })}
      </div>

      <button
        type="button"
        onClick={skip}
        disabled={visible.length < 2 || busy !== null}
        className="text-small inline-flex h-11 items-center justify-center gap-1.5 rounded-xl border border-field-border bg-field px-4 text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-45"
      >
        Skip for now
      </button>
    </section>
  )
}
