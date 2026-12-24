"use client"

import { useState, type CSSProperties, type PointerEvent } from "react"
import { cn } from "@/lib/utils"
import { formatDay, formatDayLong } from "../lib/bars"
import { isShort, type DayCell } from "../lib/shiftella-health"

const num = (n: number) => n.toLocaleString("en")

/** "Sat 20 Dec: 2 of 288 checks failed". Short enough for one line at 320 px. */
function describeDay(c: DayCell): string {
  const day = formatDayLong(c.day)
  if (c.checks === 0) return `${day}: no checks`
  const few = `only ${num(c.checks)} of ${num(c.expected)} checks`
  if (c.state === "gap") return `${day}: ${few}`
  if (c.failed > 0) return `${day}: ${isShort(c) ? `${num(c.failed)} failed, ${few}` : `${num(c.failed)} of ${num(c.checks)} checks failed`}`
  return `${day}: ${num(c.checks)} checks passed${c.avgMs === null ? "" : ` · ${num(c.avgMs)} ms`}`
}

/** One mark a day, today on the right. The height says the same as the colour: full = something failed, a stub = not enough checks to tell. */
export const dayMark: Record<DayCell["state"], string> = {
  ok: "h-3/4 bg-emerald-500",
  failed: "h-full bg-destructive",
  gap: "h-1/4 bg-muted-foreground/35",
}

export function UptimeStrip({ cells, label }: { cells: DayCell[]; label: string }) {
  const [active, setActive] = useState<string | null>(null)
  const shown = cells.find((c) => c.day === active)

  function point(e: PointerEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect()
    if (!box.width) return
    const i = Math.floor(((e.clientX - box.left) / box.width) * cells.length)
    setActive(cells[Math.min(cells.length - 1, Math.max(0, i))]?.day ?? null)
  }

  return (
    <figure className="grid gap-1.5">
      <div
        aria-hidden
        className="flex h-11 touch-pan-y items-end gap-[2px] border-b border-hairline pt-3"
        onPointerDown={point}
        onPointerMove={point}
        onPointerLeave={(e) => e.pointerType === "mouse" && setActive(null)}
      >
        {cells.map((c, i) => (
          <span key={c.day} className="flex h-full flex-1 items-end">
            <span
              style={{ "--i": i } as CSSProperties}
              className={cn("chart-bar w-full rounded-t-[3px]", dayMark[c.state], active !== null && c.day !== active && "opacity-45")}
            />
          </span>
        ))}
      </div>
      <p aria-hidden className="text-caption flex min-h-[1lh] justify-between gap-3 text-muted-foreground tabular-nums">
        {shown ? (
          <span className="text-foreground">{describeDay(shown)}</span>
        ) : (
          <>
            <span>{cells[0] ? formatDay(cells[0].day) : ""}</span>
            <span>Today (Prague)</span>
          </>
        )}
      </p>
      {/* On a wrapper: a table itself doesn't shrink to sr-only's 1px and would widen the page on phones. */}
      <div className="sr-only">
        <table>
          <caption>{label} per day</caption>
          <tbody>
            {cells.map((c) => (
              <tr key={c.day}>
                <td>{describeDay(c)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  )
}
