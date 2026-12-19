import { Skeleton } from "@/components/ui/skeleton"

/** Shaped like the entry form: toggle, amount card, chips, fields. */
export function EntrySkeleton() {
  return (
    <div className="grid gap-4" aria-hidden>
      <Skeleton className="h-11 w-full rounded-xl" />
      <Skeleton className="h-24 w-full rounded-xl" />
      <div className="flex flex-wrap gap-2">
        {[20, 24, 16, 28, 20, 18].map((w, i) => (
          <Skeleton key={i} className="h-11 rounded-full" style={{ width: `${w * 4}px` }} />
        ))}
      </div>
      <Skeleton className="h-11 w-full rounded-lg" />
    </div>
  )
}

/** Rows of a list, in a card. */
export function ListSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="grid gap-4" aria-hidden>
      <Skeleton className="h-28 w-full rounded-xl" />
      <div className="glass grid gap-3 rounded-xl p-4">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex items-center gap-3">
            <Skeleton className="size-2.5 rounded-full" />
            <Skeleton className="h-4 flex-1" />
            <Skeleton className="h-4 w-16" />
          </div>
        ))}
      </div>
    </div>
  )
}
