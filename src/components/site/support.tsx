import type { ReactNode } from "react"
import { ArrowUpRight, Coffee } from "@/components/icons"
import { cn } from "@/lib/utils"
import { SUPPORT_URL } from "./site-links"

/**
 * Buy Me a Coffee, as a card at the end of something useful (an article, the
 * tools). Looks like the tool cards; opens in a new tab.
 */
export function SupportCard({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <a
      href={SUPPORT_URL}
      target="_blank"
      rel="noreferrer"
      className={cn(
        "press group glass grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-4 gap-y-1 rounded-xl p-4 outline-none transition-shadow hover:[--glass-shadow:var(--shadow-glass-lg)] focus-visible:ring-3 focus-visible:ring-ring/50 sm:p-5",
        className,
      )}
    >
      <span className="row-span-2 flex size-10 items-center justify-center rounded-lg bg-secondary text-secondary-foreground">
        <Coffee className="size-5" />
      </span>
      <span className="text-card-title">{title}</span>
      <ArrowUpRight className="row-span-2 size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-text-accent" />
      <span className="text-meta text-pretty text-muted-foreground">
        {children} <span className="font-semibold text-text-accent">Buy me a coffee</span>
        <span className="sr-only"> (opens in a new tab)</span>
      </span>
    </a>
  )
}

/** The footer's quiet one-liner. */
export function SupportLine() {
  return (
    <p className="text-meta flex items-center gap-1.5 text-muted-foreground">
      <Coffee className="size-4 shrink-0 text-text-accent" />
      <span>
        Like what I make?{" "}
        <a href={SUPPORT_URL} target="_blank" rel="noreferrer" className="relative touch-target text-text-accent underline-offset-4 hover:underline">
          Buy me a coffee
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
      </span>
    </p>
  )
}
