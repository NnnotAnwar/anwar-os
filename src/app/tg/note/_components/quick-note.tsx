"use client"

import { useRouter } from "next/navigation"
import { useId, useRef, useState, useTransition } from "react"
import { toast } from "sonner"
import { CheckCircle } from "@/components/icons"
import { fieldClass } from "@/components/editor-fields"
import { MainAction } from "@/components/telegram/main-action"
import { OpenFullApp } from "@/components/telegram/mini-app-frame"
import { haptic } from "@/components/telegram/web-app"
import { cn } from "@/lib/utils"
import { titleFromBody } from "@/modules/notes/lib/title"
import { createNote } from "@/modules/notes/server-actions"

/** For text with no words to take a title from (only emoji, say). */
const FALLBACK_TITLE = "Quick note"

/**
 * Write a note fast: an optional title and the text. Saved through the notes
 * module (createNote) as a private note; without a title its first line
 * becomes one, as in the full app's editor. The id is made here once per
 * note, so a double tap or a retry can't save it twice.
 */
export function QuickNote() {
  const id = useId()
  const [title, setTitle] = useState("")
  const [body, setBody] = useState("")
  const [saved, setSaved] = useState<{ id: string; title: string } | null>(null)
  const [saving, startSaving] = useTransition()
  const noteId = useRef<string | null>(null)
  const bodyField = useRef<HTMLTextAreaElement>(null)

  // The page stays alive between visits: opening Quick note again from Today
  // showed the last "Note saved" instead of an empty note. A new visit after a
  // save starts over; a draft not saved yet stays.
  const { bfcacheId } = useRouter()
  const [visit, setVisit] = useState(bfcacheId)
  if (visit !== bfcacheId) {
    setVisit(bfcacheId)
    if (saved) {
      setTitle("")
      setBody("")
      setSaved(null)
    }
  }

  const empty = !title.trim() && !body.trim()

  function save() {
    if (empty || saving) return
    const finalTitle = (title.trim() || titleFromBody(body) || FALLBACK_TITLE).slice(0, 200)
    noteId.current ??= crypto.randomUUID()
    const newId = noteId.current
    startSaving(async () => {
      const result = await createNote({ id: newId, title: finalTitle, body }).catch(() => ({
        ok: false as const,
        error: "The note wasn't saved. Check your connection and try again.",
      }))
      if (!result.ok) {
        haptic("error")
        toast.error(result.error)
        return
      }
      haptic("success")
      // The next note gets its own id (a retry of this one kept it).
      noteId.current = null
      setSaved({ id: result.id, title: finalTitle })
    })
  }

  function again() {
    haptic("select")
    noteId.current = null
    setTitle("")
    setBody("")
    setSaved(null)
    // The field mounts again with the form; focus it once it's there.
    requestAnimationFrame(() => bodyField.current?.focus())
  }

  if (saved) {
    return (
      <div className="grid gap-4">
        <div className="glass grid justify-items-center gap-2 rounded-xl px-5 py-8 text-center" role="status">
          <CheckCircle className="size-8 text-text-accent" />
          <p className="text-card-title">Note saved</p>
          <p className="text-body max-w-full break-words">{saved.title}</p>
          <p className="text-caption text-muted-foreground">Private, in Notes</p>
          <OpenFullApp href={`/app/notes/${saved.id}`} label="Open in anwar.os" />
        </div>
        <MainAction text="New note" onClick={again} />
      </div>
    )
  }

  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        save()
      }}
    >
      <label htmlFor={`${id}-title`} className="sr-only">
        Title
      </label>
      <input
        id={`${id}-title`}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="Title (optional)"
        maxLength={200}
        autoComplete="off"
        enterKeyHint="next"
        onKeyDown={(e) => {
          // Enter moves on to the text rather than saving half a note.
          if (e.key === "Enter") {
            e.preventDefault()
            bodyField.current?.focus()
          }
        }}
        className={cn(fieldClass, "h-11 font-display text-lg font-bold md:h-11 md:text-lg")}
      />
      <label htmlFor={`${id}-body`} className="sr-only">
        Note
      </label>
      <textarea
        id={`${id}-body`}
        ref={bodyField}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder="Write it down…"
        maxLength={100_000}
        autoFocus
        className="glass field-sizing-content min-h-[40svh] w-full resize-none rounded-xl px-4 py-3 text-base leading-relaxed outline-none placeholder:text-muted-foreground focus-visible:ring-3 focus-visible:ring-accent-500/20"
      />
      <p className="text-caption px-1 text-muted-foreground">Saved as a private note. No title? The first line becomes one.</p>
      <MainAction text="Save note" onClick={save} disabled={empty} pending={saving} />
    </form>
  )
}
