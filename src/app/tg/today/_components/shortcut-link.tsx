"use client"

import Link from "next/link"
import type { ReactNode } from "react"
import { haptic } from "@/components/telegram/web-app"

/** A 44px icon link in the Mini App header; `children` is an optional badge. */
export function ShortcutLink({ href, label, icon, children }: { href: string; label: string; icon: ReactNode; children?: ReactNode }) {
  return (
    <Link
      href={href}
      onClick={() => haptic("select")}
      className="relative grid size-11 place-items-center rounded-lg text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      {icon}
      <span className="sr-only">{label}</span>
      {children}
    </Link>
  )
}
