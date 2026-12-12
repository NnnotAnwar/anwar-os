import NextLink from "next/link"
import { NAV_TAB } from "@/components/motion"
import { cn } from "@/lib/utils"

const sections = [
  { href: "/app/analytics", label: "Site" },
  { href: "/app/analytics/shiftella", label: "Shiftella" },
] as const

/** Site views or Shiftella app opens: the two sources of the analytics page. */
export function AnalyticsNav({ current }: { current: (typeof sections)[number]["href"] }) {
  return (
    <nav aria-label="Analytics sources" className="segmented justify-self-start">
      {sections.map((s) => (
        <NextLink
          key={s.href}
          href={s.href}
          transitionTypes={NAV_TAB}
          aria-current={s.href === current ? "page" : undefined}
          className={cn(
            "text-small flex min-h-9 items-center rounded-lg px-3 text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-11",
            s.href === current && "segment-active text-foreground",
          )}
        >
          {s.label}
        </NextLink>
      ))}
    </nav>
  )
}
