"use client"

import type { ReactNode } from "react"
import Link from "next/link"
import { Plus } from "@/components/icons"
import { buttonVariants } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"

export type CreateItem = { label: string; href: string; icon: ReactNode }

/** The header "New" button: a direct link with one module, a menu with several. */
export function CreateMenu({ items }: { items: CreateItem[] }) {
  if (items.length === 0) return null

  if (items.length === 1) {
    const [only] = items
    return (
      <Link href={only!.href} className={cn(buttonVariants(), "gap-1.5 max-sm:size-10 max-sm:px-0 [&_svg]:max-sm:size-5")}>
        <Plus />
        <span className="hidden sm:inline">{only!.label}</span>
        <span className="sr-only sm:hidden">{only!.label}</span>
      </Link>
    )
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={cn(buttonVariants(), "group gap-1.5 max-sm:size-10 max-sm:px-0 [&_svg]:max-sm:size-5")} aria-label="Create something new">
        {/* Turns into a cross while the menu is open. */}
        <Plus className="transition-transform duration-(--duration-move) ease-(--ease-spring) group-data-popup-open:rotate-45" />
        <span className="hidden sm:inline">New</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="menu-cascade w-56 max-w-[calc(100vw-1.5rem)]">
        {items.map((item) => (
          <DropdownMenuItem key={item.href} render={<Link href={item.href} />}>
            {item.icon}
            {item.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
