"use client"

import Link from "next/link"
import { useState, type ReactNode } from "react"
import { ChevronRight, MoreHorizontal } from "@/components/icons"
import { haptic } from "@/components/telegram/web-app"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"

export type MoreLink = { href: string; label: string; icon: ReactNode; hint?: ReactNode }

/**
 * The Today header's "More": a 44px button that opens a sheet with osbot's
 * other Mini App screens (Trip, Maintenance, People), each with a line of
 * what's waiting there. Keeps the header within a 375px screen.
 */
export function MoreSheet({ links }: { links: MoreLink[] }) {
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        onClick={() => haptic("select")}
        className="relative grid size-11 place-items-center rounded-lg text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <MoreHorizontal className="size-5" />
        <span className="sr-only">More screens</span>
      </DialogTrigger>
      <DialogContent className="glass glass-menu gap-3">
        <DialogHeader>
          <DialogTitle>More</DialogTitle>
          <DialogDescription className="sr-only">osbot&apos;s other Mini App screens</DialogDescription>
        </DialogHeader>
        <ul className="grid gap-1.5">
          {links.map((link) => (
            <li key={link.href}>
              <Link
                href={link.href}
                onClick={() => {
                  haptic("select")
                  setOpen(false)
                }}
                className="press flex min-h-14 items-center gap-3 rounded-xl bg-track px-3 py-2 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent-500/12 text-text-accent">
                  {link.icon}
                </span>
                <span className="grid min-w-0 flex-1">
                  <span className="text-body-strong">{link.label}</span>
                  {link.hint && <span className="text-caption truncate text-muted-foreground">{link.hint}</span>}
                </span>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
              </Link>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  )
}
