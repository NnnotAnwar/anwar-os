"use client"

import { useEffect, useRef, useState } from "react"
import { Snowflake, TriangleAlertIcon, Wheelchair } from "@/components/icons"
import { cn } from "@/lib/utils"
import type { Boards } from "../actions"
import type { Departure } from "../lib/board"
import { clockTime, delayLabel, upcoming, whenLabel, whenPhrase } from "../lib/departures"
import { modeLabels } from "../lib/modes"
import type { StopBoard } from "../schema"
import { liveBoards } from "../server-actions"
import { LineBadge } from "./line-badge"
import { StopActions } from "./stop-actions"

/** Today and the page ask the server again this often while they're on screen. */
const REFRESH_MS = 30_000
/** The minutes count down this often between refreshes (from the departure times, on the device's clock). */
const TICK_MS = 15_000
/** Older than this, a board says when it's from (Golemio down, the phone offline). */
const STALE_MS = 2 * 60_000

/**
 * Departure boards that stay live: the server's first render, then a fresh
 * set every 30 s while the page is visible (and right away when it comes
 * back after longer), counting minutes down in between. A failed refresh
 * keeps what's shown. `today`: compact, for the Today tile; `page`: full
 * boards with platforms, accessibility, notices and each stop's actions.
 */
export function LiveBoards({ initial, scope }: { initial: Boards; scope: "today" | "page" }) {
  const [data, setData] = useState(initial)
  // The server's clock for the first render (so it hydrates as rendered), the device's after.
  const [now, setNow] = useState(() => Date.parse(initial.now))
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set())

  // Today and the page stay alive between visits: a new render from the server
  // (coming back by a link) replaces what the last visit showed.
  const [snapshot, setSnapshot] = useState(initial)
  if (snapshot !== initial) {
    setSnapshot(initial)
    setData(initial)
    setNow(Date.parse(initial.now))
  }
  // When the boards shown were made, for the check on coming back below.
  const madeAt = useRef(Date.parse(initial.now))
  useEffect(() => {
    madeAt.current = Date.parse(data.now)
  }, [data])

  useEffect(() => {
    let last = madeAt.current
    let cancelled = false
    const tick = () => setNow(Date.now())
    async function refresh() {
      if (document.visibilityState !== "visible") return
      last = Date.now()
      const res = await liveBoards(scope).catch(() => null)
      if (cancelled || !res?.ok) return
      setData(res.value)
      tick()
    }
    const onVisibility = () => {
      if (document.visibilityState !== "visible") return
      tick()
      if (Date.now() - last >= REFRESH_MS) void refresh()
    }
    tick()
    // Shown again after a while (back to a kept-alive page): the boards may be
    // hours old, with the stops in their Today window changed. Ask at once.
    if (Date.now() - last >= REFRESH_MS) void refresh()
    const ticker = setInterval(tick, TICK_MS)
    const poller = setInterval(() => void refresh(), REFRESH_MS)
    document.addEventListener("visibilitychange", onVisibility)
    return () => {
      cancelled = true
      clearInterval(ticker)
      clearInterval(poller)
      document.removeEventListener("visibilitychange", onVisibility)
    }
  }, [scope])

  const boards = data.boards.filter((b) => !b.id || !hidden.has(b.id))
  const at = new Date(now)
  const page = scope === "page"

  if (page && boards.length === 0) return null
  return (
    <ul className={cn("motion-list grid", page ? "gap-3" : "gap-4")}>
      {boards.map((board, index) => {
        const saved = page && board.id ? data.stops.find((s) => s.id === board.id) : undefined
        return (
          <li key={board.id ?? board.title} className={cn(page && "glass grid gap-3 rounded-xl p-4 md:p-5")}>
            <BoardView board={board} now={at} timeZone={data.timezone} scope={scope}>
              {saved && (
                <StopActions
                  stop={saved}
                  first={index === 0}
                  last={index === boards.length - 1}
                  onHide={(id) => setHidden((h) => new Set(h).add(id))}
                  onRestore={(id) =>
                    setHidden((h) => {
                      const next = new Set(h)
                      next.delete(id)
                      return next
                    })
                  }
                />
              )}
            </BoardView>
          </li>
        )
      })}
    </ul>
  )
}

function BoardView({ board, now, timeZone, scope, children }: { board: StopBoard; now: Date; timeZone: string; scope: "today" | "page"; children?: React.ReactNode }) {
  const page = scope === "page"
  const departures = upcoming(board.departures, now, { limit: page ? 8 : 4 })
  // One platform (the subtitle names it): no need to repeat it on every row.
  const platforms = new Set(departures.map((d) => d.platform)).size > 1
  const fetched = board.fetchedAt ? Date.parse(board.fetchedAt) : null
  const stale = fetched !== null && now.getTime() - fetched > STALE_MS
  const headingId = `board-${board.id ?? board.title}-${scope}`
  return (
    <section aria-labelledby={headingId} className="grid min-w-0 gap-1.5">
      <div className="flex min-w-0 items-start gap-2">
        <div className="grid min-w-0 flex-1">
          <h3 id={headingId} className={cn("truncate", page ? "text-card-title" : "text-body-strong")}>
            {board.title}
          </h3>
          {board.subtitle && <p className="text-caption truncate text-muted-foreground">{board.subtitle}</p>}
        </div>
        {children}
      </div>
      {board.unavailable ? (
        <p className="text-meta text-muted-foreground">Departures from here are unavailable right now.</p>
      ) : departures.length === 0 ? (
        <p className="text-meta text-muted-foreground">Nothing leaves in the next two hours.</p>
      ) : (
        <ol className="motion-list grid" aria-label={`Next departures from ${board.title}`}>
          {departures.map((d) => (
            <DepartureRow key={`${d.trip}-${d.stopId}`} d={d} now={now} timeZone={timeZone} page={page} platforms={platforms} />
          ))}
        </ol>
      )}
      {page &&
        board.notices.map((notice) => (
          <p key={notice} className="text-caption flex items-start gap-1.5 rounded-lg bg-warning-surface px-2.5 py-2 text-warning-text">
            <TriangleAlertIcon className="mt-px size-3.5 shrink-0" />
            <span className="min-w-0 break-words">{notice}</span>
          </p>
        ))}
      {stale && fetched !== null && <p className="text-caption text-muted-foreground">As of {clockTime(new Date(fetched).toISOString(), timeZone)}: live data is late.</p>}
    </section>
  )
}

function DepartureRow({ d, now, timeZone, page, platforms }: { d: Departure; now: Date; timeZone: string; page: boolean; platforms: boolean }) {
  const delay = delayLabel(d.delay)
  const when = whenLabel(d.at, now, timeZone)
  const late = (d.delay ?? 0) > 0
  const spoken = [
    `${d.night ? "Night " : ""}${modeLabels[d.mode].toLowerCase()} ${d.line} to ${d.headsign}`,
    whenPhrase(d.at, now, timeZone),
    d.delay ? `${Math.abs(d.delay)} min ${d.delay > 0 ? "late" : "early"}` : "",
    page && platforms && d.platform ? `platform ${d.platform}` : "",
    page && d.wheelchair ? "step-free" : "",
    page && d.airCon ? "air-conditioned" : "",
  ]
    .filter(Boolean)
    .join(", ")
  // Read out as one sentence; the badge, columns and icons are for the eye.
  return (
    <li className={cn("flex min-w-0 items-center", page ? "min-h-11 border-b border-hairline last:border-b-0" : "min-h-9")}>
      <span className="sr-only">{spoken}</span>
      <span className="flex min-w-0 flex-1 items-center gap-2.5" aria-hidden>
        <LineBadge line={d.line} mode={d.mode} night={d.night} />
        <span className="grid min-w-0 flex-1">
          <span className="text-body truncate">{d.headsign}</span>
          {page && ((platforms && d.platform) || d.wheelchair || d.airCon) && (
            <span className="text-caption flex items-center gap-1.5 text-muted-foreground">
              {platforms && d.platform && <span>Platform {d.platform}</span>}
              {d.wheelchair && <Wheelchair className="size-3.5" />}
              {d.airCon && <Snowflake className="size-3.5" />}
            </span>
          )}
        </span>
        <span className="flex shrink-0 items-baseline gap-1.5 tabular-nums">
          {delay && <span className={`text-caption font-semibold ${late ? "text-warning-text" : "text-emerald-700 dark:text-emerald-300"}`}>{delay}</span>}
          <span className={cn("text-body-strong min-w-12 text-right", when === "now" && "text-text-accent")}>{when}</span>
        </span>
      </span>
    </li>
  )
}
