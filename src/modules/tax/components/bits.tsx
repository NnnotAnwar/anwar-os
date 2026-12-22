import type { ComponentType, ReactNode } from "react"
import { CheckCircle, InfoIcon, TriangleAlertIcon } from "@/components/icons"
import { cn } from "@/lib/utils"
import { formatDay, type Deadline } from "../lib/deadlines"
import type { Verdict } from "../lib/path"

// Small pieces shared by the list and the year page. Server- and client-safe.

/** A chip-style radio or toggle button. */
export const chip = (on: boolean) =>
  cn(
    "text-small min-h-11 rounded-lg border px-3 py-1.5 text-left outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-9",
    on ? "border-primary bg-primary text-primary-foreground" : "border-field-border bg-field text-muted-foreground hover:text-foreground",
  )

/** A section of the year page: a glass card with an id to jump to and a heading. */
export function Section({
  id,
  title,
  icon: Icon,
  aside,
  children,
}: {
  id: string
  title: string
  icon: ComponentType<{ className?: string }>
  aside?: ReactNode
  children: ReactNode
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="glass grid min-w-0 scroll-mt-28 gap-4 rounded-xl p-4 md:p-6">
      <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-2">
        <h2 id={`${id}-title`} className="text-card-title flex items-center gap-2">
          <Icon className="size-5 text-text-accent" />
          {title}
        </h2>
        {aside && <div className="ml-auto flex items-center gap-1">{aside}</div>}
      </div>
      {children}
    </section>
  )
}

/** A thin progress bar: `value` of `max`. */
export function Meter({ value, max, label }: { value: number; max: number; label: string }) {
  const percent = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0
  return (
    <div className="h-1.5 overflow-hidden rounded-full bg-track" role="progressbar" aria-label={label} aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${percent}%` }} />
    </div>
  )
}

const verdictTone: Record<Verdict["kind"], string> = {
  file: "bg-warning-surface text-warning-text",
  settlement: "bg-accent-500/10 text-text-accent",
  unsure: "bg-track text-foreground",
  incomplete: "bg-track text-muted-foreground",
}

const verdictWords: Record<Verdict["kind"], string> = {
  file: "File yourself",
  settlement: "Employer's settlement",
  unsure: "Check first",
  incomplete: "Questions open",
}

// The type style sits outside cn(): tailwind-merge reads `text-caption` as a
// text colour and would drop it next to the tone's colour.
export function VerdictChip({ kind, className }: { kind: Verdict["kind"]; className?: string }) {
  return <span className={`text-caption ${cn("inline-flex h-6 shrink-0 items-center rounded-md px-2 whitespace-nowrap", verdictTone[kind], className)}`}>{verdictWords[kind]}</span>
}

/** The verdict with its reasons and notes. */
export function VerdictBox({ verdict }: { verdict: Verdict }) {
  const Icon = verdict.kind === "file" ? TriangleAlertIcon : verdict.kind === "settlement" ? CheckCircle : InfoIcon
  return (
    <div className={cn("grid gap-2 rounded-xl p-3 md:p-4", verdictTone[verdict.kind])} aria-live="polite">
      <p className="text-body-strong flex items-start gap-2">
        <Icon className="mt-0.5 size-4 shrink-0" />
        <span>{verdict.title}</span>
      </p>
      {verdict.reasons.length > 0 && (
        <ul className="text-meta grid list-disc gap-1 pl-10 text-foreground">
          {verdict.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}
      {verdict.notes.length > 0 && (
        <ul className="text-caption grid gap-1 pl-6 text-muted-foreground">
          {verdict.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** "in 132 days", "today", "3 days ago". */
export function daysFrom(today: string, day: string) {
  const days = Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)
  if (days === 0) return "today"
  if (days === 1) return "tomorrow"
  if (days > 0) return `in ${days} days`
  return days === -1 ? "yesterday" : `${-days} days ago`
}

/** The deadlines, the one that counts highlighted. */
export function DeadlineList({ deadlines, main, today }: { deadlines: Deadline[]; main: string; today: string }) {
  return (
    <ul className="grid gap-1.5">
      {deadlines.map((d) => {
        const on = d.id === main
        const past = d.day < today
        return (
          <li key={d.id} className={cn("grid gap-0.5 rounded-lg px-3 py-2", on ? "bg-accent-500/10" : "bg-field")}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className={cn("text-body min-w-0", on && "font-semibold")}>
                {d.label}
                {on && <span className="sr-only"> (this year&apos;s)</span>}
              </span>
              <span className={cn("text-body tabular-nums", on ? "font-semibold text-text-accent" : past && "text-muted-foreground line-through")}>
                {formatDay(d.day)}
              </span>
            </div>
            <span className="text-caption text-muted-foreground">
              {d.czech} · {daysFrom(today, d.day)}
            </span>
            {d.shiftedBecause && <span className="text-caption text-muted-foreground">{d.shiftedBecause}, so it moves to the next working day.</span>}
          </li>
        )
      })}
    </ul>
  )
}
