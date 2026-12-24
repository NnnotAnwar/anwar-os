import NextLink from "next/link"
import { NAV_TAB } from "@/components/motion"
import { cn } from "@/lib/utils"

const views = [
  { href: "/app/analytics/shiftella", label: "Opens" },
  { href: "/app/analytics/shiftella/health", label: "Health" },
] as const

/** Shiftella's two views: who opens the app, and whether it works. */
export function ShiftellaNav({ current }: { current: (typeof views)[number]["href"] }) {
  return (
    <nav aria-label="Shiftella" className="segmented">
      {views.map((v) => (
        <NextLink
          key={v.href}
          href={v.href}
          transitionTypes={NAV_TAB}
          aria-current={v.href === current ? "page" : undefined}
          className={cn(
            "text-small flex min-h-9 items-center rounded-lg px-3 text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-11",
            v.href === current && "segment-active text-foreground",
          )}
        >
          {v.label}
        </NextLink>
      ))}
    </nav>
  )
}
