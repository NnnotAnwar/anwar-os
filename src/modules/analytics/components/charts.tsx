import type { CSSProperties } from "react"

export { formatDay } from "../lib/bars"
export { DailyBars } from "./daily-bars"

/** A ranked list with a proportional bar behind each row: label left, count right. */
export function RankedList({
  rows,
  empty,
}: {
  rows: { key: string; label: string; views: number; href?: string }[]
  empty: string
}) {
  if (rows.length === 0) return <p className="text-meta text-muted-foreground">{empty}</p>
  const max = Math.max(1, ...rows.map((r) => r.views))
  return (
    <ol className="grid gap-1">
      {rows.map((row, i) => (
        <li key={row.key} className="relative flex min-h-9 items-center gap-3 overflow-hidden rounded-lg px-2.5">
          <span
            aria-hidden
            className="chart-row absolute inset-y-0 left-0 rounded-lg bg-accent-500/12"
            style={{ width: `${(row.views / max) * 100}%`, "--i": i } as CSSProperties}
          />
          <span className="text-body relative min-w-0 flex-1 truncate">
            {row.href ? (
              <a href={row.href} target="_blank" rel="noreferrer" className="relative touch-target outline-none hover:text-text-accent hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">
                {row.label}
              </a>
            ) : (
              row.label
            )}
          </span>
          <span className="text-body-strong relative tabular-nums">{row.views.toLocaleString("en")}</span>
        </li>
      ))}
    </ol>
  )
}
