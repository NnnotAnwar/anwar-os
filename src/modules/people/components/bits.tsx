"use client"

import { useTransition } from "react"
import { toast } from "sonner"
import { ChatsCircle } from "@/components/icons"
import { Button } from "@/components/ui/button"
import { safeAction } from "@/lib/optimistic"
import { cn } from "@/lib/utils"
import { rawHref } from "@/modules/files/lib/links"
import { deleteInteraction, logTalk } from "../server-actions"

/** "Anna Nováková" → "AN"; one word → its first two letters. */
export function initials(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (!words.length) return "?"
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase()
  return (words[0]![0]! + words.at(-1)![0]!).toUpperCase()
}

/** The person's photo (through Files, session-checked) or their initials on an accent disc. */
export function Avatar({ name, photoFileId, className }: { name: string; photoFileId: string | null; className?: string }) {
  if (photoFileId) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- a presigned redirect, not an optimizable asset
      <img
        src={rawHref(photoFileId, "inline")}
        alt=""
        loading="lazy"
        className={cn("size-10 shrink-0 rounded-full bg-muted object-cover ring-1 ring-foreground/10", className)}
      />
    )
  }
  return (
    <span
      aria-hidden
      className={cn(
        "text-small flex size-10 shrink-0 items-center justify-center rounded-full bg-accent-500/12 font-semibold text-text-accent select-none",
        className,
      )}
    >
      {initials(name)}
    </span>
  )
}

export function TagChip({ tag, className }: { tag: string; className?: string }) {
  return <span className={cn("text-caption inline-flex h-6 items-center rounded-full bg-track px-2 text-muted-foreground", className)}>{tag}</span>
}

/**
 * "Talked today" in one tap: logs it (the cadence starts over) with an Undo
 * toast that takes the entry back out. Logging the same day twice adds nothing.
 */
export function TalkedButton({
  personId,
  name,
  compact = false,
  className,
}: {
  personId: string
  name: string
  compact?: boolean
  className?: string
}) {
  const [pending, start] = useTransition()
  function talked() {
    start(async () => {
      const result = await safeAction(() => logTalk({ id: personId }))
      if (!result.ok) return void toast.error(result.error)
      if (!result.value.added) return void toast.success(`Already logged today with ${name}`)
      const entry = result.value.interaction.id
      toast.success(`Talked with ${name} today`, {
        action: {
          label: "Undo",
          onClick: async () => {
            const undone = await safeAction(() => deleteInteraction({ id: entry }))
            if (!undone.ok) toast.error(undone.error)
          },
        },
      })
    })
  }
  return (
    <Button
      type="button"
      variant="outline"
      size={compact ? "sm" : "lg"}
      className={cn(compact ? "h-11 md:h-8" : "h-11 md:h-9", className)}
      onClick={talked}
      disabled={pending}
      aria-label={compact ? `Talked with ${name} today` : undefined}
    >
      <ChatsCircle />
      {compact ? "Talked" : "Talked today"}
    </Button>
  )
}
