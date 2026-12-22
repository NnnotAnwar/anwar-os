"use client"

import { useEffect, useRef, useState, useTransition } from "react"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { Search, X } from "@/components/icons"
import { cn } from "@/lib/utils"

/** Filters through `?q=` and keeps the other filters (view, kind) in the URL. Same as the links search. */
export function MediaSearch({ initialQuery }: { initialQuery: string }) {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const [value, setValue] = useState(initialQuery)
  // The page stays alive between visits: a link back to the list without ?q=
  // must empty the box too. Only queries this box didn't send itself reset it,
  // so the echo of what's being typed never overwrites newer keystrokes.
  const [sent, setSent] = useState(initialQuery)
  const [shown, setShown] = useState(initialQuery)
  if (initialQuery !== shown) {
    setShown(initialQuery)
    if (initialQuery !== sent) {
      setValue(initialQuery)
      setSent(initialQuery)
    }
  }
  const [pending, startTransition] = useTransition()
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => () => clearTimeout(timer.current), [])

  function update(next: string) {
    setValue(next)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      const search = new URLSearchParams(params)
      const q = next.trim()
      if (q) search.set("q", q)
      else search.delete("q")
      const qs = search.toString()
      setSent(q)
      startTransition(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }))
    }, 200)
  }

  return (
    <div className="relative">
      <Search
        className={cn(
          "pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground",
          pending && "animate-pulse",
        )}
      />
      <input
        id="list-filter"
        type="search"
        value={value}
        onChange={(e) => update(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && update("")}
        placeholder="Search titles, authors, notes"
        aria-label="Search books and films"
        className="h-11 w-full rounded-lg border border-field-border bg-field pr-11 pl-9 text-base outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:h-9 md:pr-9 md:text-sm [&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <button
          type="button"
          onClick={() => update("")}
          aria-label="Clear search"
          className="absolute top-1/2 right-0 flex size-11 -translate-y-1/2 items-center justify-center rounded-lg text-muted-foreground outline-none hover:bg-track hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 md:right-2 md:size-6 md:rounded-md"
        >
          <X className="size-3.5" />
        </button>
      )}
    </div>
  )
}
