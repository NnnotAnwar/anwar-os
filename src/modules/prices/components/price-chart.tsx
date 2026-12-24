"use client"

import { useCallback, useState, type PointerEvent } from "react"
import { cn } from "@/lib/utils"
import { formatDay } from "../lib/dates"
import { formatPrice } from "../lib/format"
import type { PricePoint } from "../schema"

// The price as a step line (a price holds until it changes), drawn like
// Budget's plan chart: one accent series, hairline gridlines, 11px tabular
// labels at the container's real width, a hover / tap readout and the values
// in a hidden table for screen readers. The target, when set, is dashed.
const LINE = "stroke-accent-600 dark:stroke-accent-500"
const FILL = "fill-accent-600 dark:fill-accent-500"
const TARGET = "stroke-[#0d9488] dark:stroke-[#0f9f90]"
const PAD = { top: 16, right: 12, bottom: 24, left: 64 }

function niceStep(range: number) {
  if (range <= 0) return 100
  const raw = range / 3
  const exp = 10 ** Math.floor(Math.log10(raw))
  const f = raw / exp
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * exp
}

export function PriceChart({
  points,
  currency,
  targetMinor,
  until,
  timeZone,
}: {
  /** Oldest first. */
  points: PricePoint[]
  currency: string
  targetMinor: number | null
  /** Where the line ends (the last check, else the last point). */
  until: string | null
  timeZone: string
}) {
  const [hover, setHover] = useState<number | null>(null)
  const [W, setW] = useState(640)
  const H = W < 480 ? 180 : 220
  const measure = useCallback((el: HTMLDivElement | null) => {
    if (!el) return
    const observer = new ResizeObserver(([entry]) => entry && setW(Math.max(260, Math.round(entry.contentRect.width))))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const series = points.filter((p) => p.currency === currency)
  if (series.length === 0) return null
  const start = new Date(series[0]!.at).getTime()
  const end = Math.max(new Date(until ?? series.at(-1)!.at).getTime(), new Date(series.at(-1)!.at).getTime(), start + 3_600_000)
  const values = series.map((p) => p.minor).concat(targetMinor !== null ? [targetMinor] : [])
  const low = Math.min(...values)
  const high = Math.max(...values)
  const step = niceStep(Math.max(high - low, high * 0.05))
  const min = Math.max(0, Math.floor((low - step / 2) / step) * step)
  const max = Math.max(min + step, Math.ceil((high + step / 4) / step) * step)
  const x = (t: number) => PAD.left + ((t - start) / (end - start)) * (W - PAD.left - PAD.right)
  const y = (v: number) => PAD.top + (1 - (v - min) / (max - min)) * (H - PAD.top - PAD.bottom)
  const ticks = Array.from({ length: Math.round((max - min) / step) + 1 }, (_, i) => min + i * step)

  // Step path: horizontal to the next point's time, then vertical to its price.
  let path = ""
  series.forEach((p, i) => {
    const px = x(new Date(p.at).getTime())
    path += i === 0 ? `M${px.toFixed(1)},${y(p.minor).toFixed(1)}` : `H${px.toFixed(1)}V${y(p.minor).toFixed(1)}`
  })
  path += `H${x(end).toFixed(1)}`

  const lowestIndex = series.reduce((best, p, i) => (p.minor < series[best]!.minor ? i : best), 0)
  const lowest = series[lowestIndex]!
  const last = series.at(-1)!

  function onMove(e: PointerEvent<SVGSVGElement>) {
    const box = e.currentTarget.getBoundingClientRect()
    const t = start + (((e.clientX - box.left) / box.width) * W - PAD.left) / (W - PAD.left - PAD.right) * (end - start)
    // The point in force at that time.
    let i = 0
    while (i + 1 < series.length && new Date(series[i + 1]!.at).getTime() <= t) i++
    setHover(i)
  }

  const h = hover !== null ? series[hover] : null
  const label = (minor: number) => formatPrice(minor, currency)
  return (
    <figure className="grid gap-2">
      <div ref={measure} className="relative">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="h-auto w-full touch-pan-y overflow-visible"
          role="img"
          aria-label={`Price from ${formatDay(series[0]!.at, timeZone)} to now: lowest ${label(lowest.minor)} on ${formatDay(lowest.at, timeZone)}, now ${label(last.minor)}. The table below has every value.`}
          onPointerMove={onMove}
          onPointerDown={onMove}
          onPointerLeave={() => setHover(null)}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} className="stroke-hairline" strokeWidth="1" />
              <text x={PAD.left - 8} y={y(t)} textAnchor="end" dominantBaseline="middle" className="fill-muted-foreground text-[11px] tabular-nums">
                {label(t)}
              </text>
            </g>
          ))}
          <text x={PAD.left} y={H - 6} className="fill-muted-foreground text-[11px] tabular-nums">
            {formatDay(series[0]!.at, timeZone, false)}
          </text>
          <text x={W - PAD.right} y={H - 6} textAnchor="end" className="fill-muted-foreground text-[11px]">
            Now
          </text>
          {targetMinor !== null && targetMinor >= min && targetMinor <= max && (
            <line x1={PAD.left} x2={W - PAD.right} y1={y(targetMinor)} y2={y(targetMinor)} className={TARGET} strokeWidth="1.5" strokeDasharray="6 4" />
          )}
          <path d={path} pathLength="1" fill="none" className={cn(LINE, "chart-line")} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          {series.length > 1 && (
            <circle cx={x(new Date(lowest.at).getTime())} cy={y(lowest.minor)} r="4" className={cn(FILL, "chart-late stroke-background")} strokeWidth="2" />
          )}
          <circle cx={x(end)} cy={y(last.minor)} r="4" className={cn(FILL, "chart-late stroke-background")} strokeWidth="2" />
          {h && (
            <g aria-hidden>
              <line x1={x(new Date(h.at).getTime())} x2={x(new Date(h.at).getTime())} y1={PAD.top} y2={H - PAD.bottom} className="stroke-muted-foreground/50" strokeWidth="1" />
              <circle cx={x(new Date(h.at).getTime())} cy={y(h.minor)} r="4" className={cn(FILL, "stroke-background")} strokeWidth="2" />
            </g>
          )}
        </svg>
        {h && (
          <div
            aria-hidden
            className="glass glass-menu text-caption pointer-events-none absolute top-0 grid gap-0.5 rounded-lg p-2 tabular-nums"
            style={{
              left: `${(x(new Date(h.at).getTime()) / W) * 100}%`,
              transform: `translateX(${x(new Date(h.at).getTime()) > W / 2 ? "calc(-100% - 8px)" : "8px"})`,
            }}
          >
            <span className="font-semibold">{label(h.minor)}</span>
            <span className="text-muted-foreground">From {formatDay(h.at, timeZone)}</span>
            {h.availability === "out_of_stock" && <span className="text-muted-foreground">Out of stock</span>}
          </div>
        )}
      </div>
      {targetMinor !== null && (
        <figcaption className="text-caption flex items-center gap-1.5 text-muted-foreground" aria-hidden>
          <svg width="18" height="4">
            <line x1="0" y1="2" x2="18" y2="2" className={TARGET} strokeWidth="2" strokeDasharray="4 3" />
          </svg>
          Your target, {label(targetMinor)}
        </figcaption>
      )}
      <table className="sr-only">
        <caption>Price history in {currency}</caption>
        <tbody>
          {series.map((p) => (
            <tr key={p.id}>
              <th scope="row">{formatDay(p.at, timeZone)}</th>
              <td>{label(p.minor)}</td>
              <td>{p.availability.replace("_", " ")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  )
}
