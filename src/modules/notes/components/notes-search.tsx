"use client"

import { useEffect, useRef, useState, useTransition, type Ref } from "react"
import { usePathname, useRouter } from "next/navigation"
import { Search, X } from "@/components/icons"
import { cn } from "@/lib/utils"

/** Filters the list through `?q=`, so a search survives reloads and can be linked. */
export function NotesSearch({ initialQuery, inputRef }: { initialQuery: string; inputRef?: Ref<HTMLInputElement> }) {
  const router = useRouter()
  const pathname = usePathname()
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
      const q = next.trim()
      setSent(q)
      startTransition(() => router.replace(q ? `${pathname}?q=${encodeURIComponent(q)}` : pathname, { scroll: false }))
    }, 200)
  }

  return (
    <div className="relative">
      <Search
        aria-hidden
        className={cn(
          "pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground",
          pending && "animate-pulse",
        )}
      />
      <input
        ref={inputRef}
        type="search"
        value={value}
        onChange={(e) => update(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && update("")}
        placeholder="Filter notes"
        aria-label="Filter notes"
        className="h-11 w-full rounded-lg border border-field-border bg-field pr-11 pl-9 md:h-9 md:pr-9 text-base outline-none md:text-sm placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <button
          type="button"
          onClick={() => update("")}
          aria-label="Clear filter"
          className="absolute top-1/2 right-0 flex size-11 -translate-y-1/2 items-center justify-center rounded-lg text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 md:right-2 md:size-6 md:rounded-md"
        >
          <X className="size-3.5" />
        </button>
      )}
    </div>
  )
}
