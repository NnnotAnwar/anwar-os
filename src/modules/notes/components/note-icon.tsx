"use client"

import { useState } from "react"
import { toast } from "sonner"
import { Smiley } from "@/components/icons"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { isNoteIcon } from "../schema"
import { setNoteIcon } from "../server-actions"

const SUGGESTED = [
  "📝", "📌", "💡", "✅", "📚", "📖", "🗒️", "📅",
  "🛒", "🍳", "🏠", "💼", "💰", "🧾", "✈️", "🚗",
  "🏃", "💪", "🧘", "🎯", "🚀", "⭐", "❤️", "🔥",
  "🌱", "☕", "🎵", "🎬", "🎮", "📷", "🎨", "✏️",
  "🧠", "💬", "📦", "🔧", "🐛", "🔒", "🎁", "🎉",
  "🌍", "🏖️", "🍕", "🐶", "👶", "🙏", "🤔", "😊",
]

/**
 * The emoji before a note's title. Picking saves at once (it's not part of the
 * autosaved text, so it never waits in the offline outbox).
 */
export function NoteIcon({
  noteId,
  icon,
  onChange,
  open,
  onOpenChange,
}: {
  noteId: string
  icon: string
  onChange: (icon: string) => void
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [typed, setTyped] = useState("")
  const typedValid = typed.trim() !== "" && isNoteIcon(typed.trim())

  async function choose(next: string) {
    const before = icon
    onChange(next)
    onOpenChange(false)
    setTyped("")
    const result = await setNoteIcon({ id: noteId, icon: next }).catch(() => null)
    if (!result?.ok) {
      onChange(before)
      toast.error(result?.error ?? "The icon wasn't saved. Check your connection and try again.")
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="glass glass-menu gap-3 sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Note icon</DialogTitle>
          <DialogDescription>Shown before the title here and in the list.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-8 gap-1" role="group" aria-label="Suggested emoji">
          {SUGGESTED.map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => void choose(emoji)}
              aria-label={emoji}
              aria-pressed={emoji === icon}
              className={cn(
                "grid aspect-square place-items-center rounded-lg text-2xl outline-none hover:bg-secondary focus-visible:ring-3 focus-visible:ring-ring/50",
                emoji === icon && "bg-secondary",
              )}
            >
              {emoji}
            </button>
          ))}
        </div>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (typedValid) void choose(typed.trim())
          }}
        >
          <label htmlFor="note-icon-input" className="sr-only">
            Any emoji
          </label>
          <Input
            id="note-icon-input"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder="Or type any emoji"
            autoComplete="off"
            enterKeyHint="done"
            className="h-9 flex-1"
            aria-invalid={typed.trim() !== "" && !typedValid}
          />
          <Button type="submit" size="lg" disabled={!typedValid}>
            Use
          </Button>
        </form>
        {icon && (
          <Button variant="ghost" size="lg" onClick={() => void choose("")} className="justify-self-start text-muted-foreground">
            Remove icon
          </Button>
        )}
      </DialogContent>
    </Dialog>
  )
}

/** The quiet "Add icon" button above the title. */
export function AddIconButton({ onClick }: { onClick: () => void }) {
  return (
    <Button variant="ghost" size="sm" onClick={onClick} className="text-muted-foreground">
      <Smiley />
      Add icon
    </Button>
  )
}
