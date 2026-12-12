"use client"

import { useState, type PointerEvent } from "react"
import { cn } from "@/lib/utils"
import { dailyBars, formatDay, formatDayLong, weeklyBars, type Bar } from "../lib/bars"
import type { DailyViews } from "../schema"

/** Longer than this, phones draw one bar per week: 90 daily bars would be a pixel wide. */
const WEEKLY_AFTER = 31

/**
 * Views per day as bars, today on the right. One series in the accent, bars
 * anchored to the baseline with rounded tops, a 2px gap between them. With the
 * axis on, pointing at or tapping a bar shows its day and count under the chart
 * (the hidden table has every value for screen readers).
 */
export function DailyBars({
  daily,
  height = "h-40",
  axis = true,
  className,
}: {
  daily: DailyViews[]
  height?: string
  axis?: boolean
  className?: string
}) {
  const total = daily.reduce((sum, d) => sum + d.views, 0)
  const weekly = daily.length > WEEKLY_AFTER
  const start = daily[0] ? formatDay(daily[0].day) : ""
  return (
    <figure className={cn("grid gap-1.5", className)}>
      <Bars bars={dailyBars(daily)} height={height} axis={axis} start={start} className={cn(weekly && "max-md:hidden")} />
      {weekly && <Bars bars={weeklyBars(daily)} height={height} axis={axis} start={start} className="md:hidden" />}
      <table className="sr-only">
        <caption>
          Views per day, {total} in total
        </caption>
        <tbody>
          {daily.map((d) => (
            <tr key={d.day}>
              <th scope="row">{formatDayLong(d.day)}</th>
              <td>{d.views}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  )
}

function Bars({
  bars,
  height,
  axis,
  start,
  className,
}: {
  bars: Bar[]
  height: string
  axis: boolean
  start: string
  className?: string
}) {
  const [active, setActive] = useState<number | null>(null)
  const max = Math.max(1, ...bars.map((b) => b.views))
  const shown = active === null ? null : bars[active]

  // The bar under the pointer, from its x position: the gaps between bars count too.
  function point(e: PointerEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect()
    if (!box.width || bars.length === 0) return
    const i = Math.floor(((e.clientX - box.left) / box.width) * bars.length)
    setActive(Math.min(bars.length - 1, Math.max(0, i)))
  }

  return (
    <div className={cn("grid gap-1.5", className)}>
      <div className="relative">
        {axis && (
          <span className="text-caption pointer-events-none absolute top-0 right-0 text-muted-foreground tabular-nums">
            {max}
          </span>
        )}
        <div className={cn("flex border-b border-hairline", height, axis && "pr-8")} aria-hidden>
          <div
            className={cn("flex h-full flex-1 items-end gap-[2px]", axis && "touch-pan-y")}
            onPointerDown={axis ? point : undefined}
            onPointerMove={axis ? point : undefined}
            onPointerLeave={axis ? (e) => e.pointerType === "mouse" && setActive(null) : undefined}
          >
            {bars.map((b, i) => (
              <span
                key={b.key}
                className="group relative flex h-full flex-1 items-end"
                title={axis ? undefined : `${b.label}: ${b.views} ${b.views === 1 ? "view" : "views"}`}
              >
                <span
                  className={cn(
                    "w-full rounded-t-[4px] transition-colors duration-150",
                    b.views ? "bg-accent-500/80 group-hover:bg-accent-600" : "bg-track",
                    b.views && i === active && "bg-accent-600",
                  )}
                  style={{ height: b.views ? `${Math.max(4, (b.views / max) * 100)}%` : "2px" }}
                />
              </span>
            ))}
          </div>
        </div>
      </div>
      {axis && bars.length > 0 && (
        <p className="text-caption flex justify-between gap-3 pr-8 text-muted-foreground tabular-nums">
          {shown ? (
            <span className="min-w-0 truncate text-foreground">
              {shown.label}: {shown.views.toLocaleString("en")} {shown.views === 1 ? "view" : "views"}
            </span>
          ) : (
            <span>{start}</span>
          )}
          <span className="shrink-0">Today (UTC)</span>
        </p>
      )}
    </div>
  )
}
