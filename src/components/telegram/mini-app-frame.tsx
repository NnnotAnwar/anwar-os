"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import type { ReactNode } from "react"
import { ExternalLink } from "@/components/icons"
import { cn } from "@/lib/utils"
import { haptic, useWebApp } from "./web-app"

export type MiniAppSection = { href: string; label: string }

/**
 * One Mini App's frame: its name, the "Open full app" link and the segmented
 * nav between its sections. Sections replace each other in history, so
 * Telegram's back button (pages below a section) and "Close" keep their meaning.
 * `actions` sit in the header before "Open full app" (Today's Inbox and Note).
 */
export function MiniAppFrame({
  title,
  fullAppHref,
  sections,
  actions,
  children,
}: {
  title: string
  /** The matching page of the full app, e.g. /app/budget. */
  fullAppHref: string
  sections: MiniAppSection[]
  actions?: ReactNode
  children: ReactNode
}) {
  const pathname = usePathname()
  // The deepest section that contains this page is the current one.
  const current = [...sections]
    .sort((a, b) => b.href.length - a.href.length)
    .find((s) => pathname === s.href || pathname.startsWith(`${s.href}/`))?.href

  return (
    <div className="grid grid-cols-1 gap-4">
      <header className="flex items-center justify-between gap-3">
        <h1 className="min-w-0 truncate font-display text-xl font-bold tracking-[-0.02em]">{title}</h1>
        <div className="flex shrink-0 items-center gap-1">
          {actions}
          <OpenFullApp href={fullAppHref} />
        </div>
      </header>
      {sections.length > 1 && (
        <nav aria-label={`${title} sections`}>
          <ul className="segmented flex w-full">
            {sections.map((s) => {
              const active = s.href === current
              return (
                <li key={s.href} className="flex-1">
                  <Link
                    href={s.href}
                    replace
                    scroll={false}
                    onClick={() => !active && haptic("select")}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "text-small flex h-9 items-center justify-center rounded-lg px-2 whitespace-nowrap text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
                      active && "segment-active text-foreground",
                    )}
                  >
                    {s.label}
                  </Link>
                </li>
              )
            })}
          </ul>
        </nav>
      )}
      {children}
    </div>
  )
}

/**
 * "Open full app ↗": the same section in anwar.os proper. Inside Telegram it
 * opens the system browser (Telegram.WebApp.openLink), where the browser's own
 * sign-in applies; in a browser, a new tab.
 */
export function OpenFullApp({ href, label = "Open full app" }: { href: string; label?: string }) {
  const app = useWebApp()
  const className =
    "text-small inline-flex h-11 items-center gap-1 rounded-lg px-1 text-text-accent outline-none hover:underline underline-offset-4 focus-visible:ring-3 focus-visible:ring-ring/50"
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener"
      className={className}
      onClick={(event) => {
        if (!app) return
        event.preventDefault()
        app.openLink(new URL(href, window.location.origin).toString())
      }}
    >
      {label}
      <ExternalLink className="size-3.5" aria-hidden />
    </a>
  )
}
