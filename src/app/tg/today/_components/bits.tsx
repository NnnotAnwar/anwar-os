import type { ReactNode } from "react"
import { Skeleton } from "@/components/ui/skeleton"

/** A titled group on a Mini App screen. */
export function Section({ title, meta, children }: { title: string; meta?: ReactNode; children: ReactNode }) {
  return (
    <section className="grid gap-2">
      <div className="flex items-baseline justify-between gap-3 px-1">
        <h2 className="text-eyebrow text-muted-foreground">{title}</h2>
        {meta && <span className="text-caption text-muted-foreground tabular-nums">{meta}</span>}
      </div>
      {children}
    </section>
  )
}

/** The friendly line a screen shows when there's nothing to list. */
export function Empty({ children }: { children: ReactNode }) {
  return <p className="glass text-small rounded-xl px-4 py-5 text-center text-muted-foreground">{children}</p>
}

/** Rows shaped like a list card while the data loads. */
export function ListSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="glass grid gap-3 rounded-xl p-4" aria-hidden>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3">
          <Skeleton className="size-6 shrink-0 rounded-full" />
          <Skeleton className="h-4 flex-1" />
        </div>
      ))}
    </div>
  )
}
