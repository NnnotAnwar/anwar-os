"use client"

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useTransition, type KeyboardEvent } from "react"
import { flushSync } from "react-dom"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { ArrowLeft, ListChecks, Pin, PinOff, TextBold, TextItalic, Trash2 } from "@/components/icons"
import { NAV_BACK } from "@/components/motion"
import { pendingRemovals } from "@/components/list/pending"
import { Button, buttonVariants } from "@/components/ui/button"
import { Kbd } from "@/components/ui/kbd"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { amendQueued, onItemSynced, queueCapture } from "@/lib/offline/client"
import { removeWithUndo } from "@/lib/undo-toast"
import { cn } from "@/lib/utils"
import { continueList, countWords, taskProgress, toggleChecklistLine, toggleTask, wrapSelection } from "../lib/checklist"
import { createNote, deleteNotes, pinNotes, saveNote } from "../server-actions"
import { NotePreview } from "./note-preview"
import { NotePublishing, type Publishing } from "./note-publishing"
import { useOutbox } from "@/components/offline/use-outbox"

type Props = {
  timezone: string
  locale: string
} & (
  | { mode: "create" }
  | {
      mode: "edit"
      id: string
      initialTitle: string
      initialBody: string
      initialPinned: boolean
      initialUpdatedAt: string
      initialPublishing: Publishing
    }
)

const unpublished: Publishing = { isPublic: false, slug: null, excerpt: "", publishedAt: null }

type Status =
  | { kind: "draft" }
  | { kind: "dirty" }
  | { kind: "saving" }
  | { kind: "saved"; at: string }
  /** Created offline: waiting in the outbox (src/lib/offline) under its future id. */
  | { kind: "local" }
  | { kind: "error"; message: string }

const AUTOSAVE_MS = 800

/**
 * One editor for new and existing notes. Everything autosaves: a new note is
 * created as soon as it has a title, and the URL switches to it in place
 * (history.replaceState) so the editor never remounts mid-sentence.
 *
 * Write / Preview: the preview renders markdown and makes "- [ ]" checklists
 * tappable; tapping anywhere else in it goes back to writing.
 *
 * Offline, a new note waits on this device (the offline outbox) under an id
 * made here, and later edits update that waiting copy. Once it syncs, the
 * note has that same id on the server, so the editor carries on as usual.
 * An existing note edited offline works the same way: its latest text waits
 * in the outbox as a "note-edit" and is saved when the connection is back.
 */
export function NoteEditor(props: Props) {
  const router = useRouter()
  const initial =
    props.mode === "edit"
      ? { id: props.id, title: props.initialTitle, body: props.initialBody, pinned: props.initialPinned }
      : { id: null, title: "", body: "", pinned: false }

  const [title, setTitle] = useState(initial.title)
  const [body, setBody] = useState(initial.body)
  const [id, setId] = useState<string | null>(initial.id)
  const [pinned, setPinned] = useState(initial.pinned)
  const [view, setView] = useState<"write" | "preview">(
    // Existing notes open read-first, like Notes on iOS; new ones open ready to type.
    props.mode === "edit" && initial.body.trim() ? "preview" : "write",
  )
  const [status, setStatus] = useState<Status>(
    props.mode === "edit" ? { kind: "saved", at: props.initialUpdatedAt } : { kind: "draft" },
  )
  const [, startTransition] = useTransition()
  const textarea = useRef<HTMLTextAreaElement>(null)

  // Refs mirror state for the save queue, which runs outside React's render cycle.
  const latest = useRef({ title: initial.title, body: initial.body })
  const saved = useRef({ title: initial.title, body: initial.body })
  const idRef = useRef<string | null>(initial.id)
  const inFlight = useRef<Promise<void> | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  /** A new note's id, made here so a retry (or the outbox) can't create it twice. */
  const newId = useRef<string | null>(null)
  /** The new note is waiting in the outbox. */
  const queued = useRef(false)
  /** An existing note's offline edit waiting in the outbox: that item's id. */
  const editItem = useRef<string | null>(null)
  /** Set while a save is being kept on the device (an amend that found the item gone queues a new one). */
  const queuedOnce = useRef(false)

  /** The queued note reached the server: from now on it's an ordinary note with this id. */
  const adopt = useCallback((noteId: string) => {
    queued.current = false
    idRef.current = noteId
    setId(noteId)
    window.history.replaceState(null, "", `/app/notes/${noteId}`)
  }, [setId])

  /** Sends the latest text if it differs from what the server has. Serialized. */
  const persist = useCallback(async (): Promise<void> => {
    clearTimeout(timer.current)
    while (inFlight.current) await inFlight.current
    const snapshot = { ...latest.current }
    if (snapshot.title === saved.current.title && snapshot.body === saved.current.body) return
    if (!snapshot.title.trim()) {
      if (idRef.current) setStatus({ kind: "error", message: "A note needs a title before it can save." })
      return
    }

    setStatus({ kind: "saving" })
    const keepOnDevice = async (noteId: string) => {
      try {
        if (queued.current) {
          if (!(await amendQueued(noteId, snapshot))) return false
        } else {
          await queueCapture("note", snapshot, noteId)
          queued.current = true
        }
      } catch (error) {
        setStatus({ kind: "error", message: error instanceof Error ? error.message : "The note couldn't be kept offline." })
        return true
      }
      saved.current = snapshot
      const upToDate = latest.current.title === snapshot.title && latest.current.body === snapshot.body
      setStatus(upToDate ? { kind: "local" } : { kind: "dirty" })
      return true
    }
    /** An existing note's text kept on the device; false: the waiting edit was already sent, save normally. */
    const keepEditOnDevice = async (noteId: string) => {
      const payload = { noteId, ...snapshot }
      try {
        if (editItem.current && !(await amendQueued(editItem.current, payload))) editItem.current = null
        if (!editItem.current) {
          if (navigator.onLine && queuedOnce.current) return false
          editItem.current = (await queueCapture("note-edit", payload)).id
        }
      } catch (error) {
        setStatus({ kind: "error", message: error instanceof Error ? error.message : "The note couldn't be kept offline." })
        return true
      }
      queuedOnce.current = true
      saved.current = snapshot
      const upToDate = latest.current.title === snapshot.title && latest.current.body === snapshot.body
      setStatus(upToDate ? { kind: "local" } : { kind: "dirty" })
      return true
    }
    const run = async () => {
      if (idRef.current && (editItem.current || !navigator.onLine)) {
        queuedOnce.current = false
        if (await keepEditOnDevice(idRef.current)) return
      }
      if (!idRef.current) {
        const noteId = (newId.current ??= crypto.randomUUID())
        if (queued.current || !navigator.onLine) {
          if (await keepOnDevice(noteId)) return
          // Already sent from the outbox: it exists under noteId now.
          adopt(noteId)
        }
      }
      let result
      try {
        result = idRef.current
          ? await saveNote({ id: idRef.current, ...snapshot })
          : await createNote({ id: newId.current!, ...snapshot })
      } catch (error) {
        // Didn't get through (offline, or a deploy changed the action): the text waits on the device.
        if (!idRef.current && (await keepOnDevice(newId.current!))) return
        if (idRef.current) {
          queuedOnce.current = false
          if (await keepEditOnDevice(idRef.current)) return
        }
        console.warn("note save failed", error)
        setStatus({ kind: "error", message: "Changes weren't saved. Check your connection; they retry on the next edit." })
        return
      }
      if (!result.ok) {
        setStatus({ kind: "error", message: result.error })
        return
      }
      saved.current = snapshot
      if (!idRef.current) {
        idRef.current = result.id
        setId(result.id)
        window.history.replaceState(null, "", `/app/notes/${result.id}`)
      }
      const upToDate = latest.current.title === snapshot.title && latest.current.body === snapshot.body
      setStatus(upToDate ? { kind: "saved", at: result.updatedAt } : { kind: "dirty" })
    }
    inFlight.current = run().finally(() => {
      inFlight.current = null
    })
    return inFlight.current
  }, [adopt, setId])

  // The waiting note was sent (by this tab, another one or the service worker):
  // carry on as an ordinary note, and send once more whatever was typed while
  // it was on its way (the outbox may have sent an earlier version).
  const outbox = useOutbox()
  const synced = useCallback(
    (itemId: string) => {
      if (itemId === editItem.current) {
        // The offline edit is on the server: saved, and anything typed since goes now.
        editItem.current = null
        setStatus({ kind: "saved", at: new Date().toISOString() })
        if (latest.current.title !== saved.current.title || latest.current.body !== saved.current.body) void persist()
        return
      }
      if (!queued.current || itemId !== newId.current) return
      adopt(itemId)
      saved.current = { title: "", body: "" }
      void persist()
    },
    [adopt, persist],
  )
  useEffect(() => onItemSynced((itemId) => synced(itemId)), [synced])
  useEffect(() => {
    if (!outbox.ready) return
    for (const itemId of [queued.current ? newId.current : null, editItem.current]) {
      if (itemId && !outbox.items.some((i) => i.id === itemId)) synced(itemId)
    }
  }, [outbox, synced])

  function edit(next: { title?: string; body?: string }) {
    latest.current = { ...latest.current, ...next }
    if (next.title !== undefined) setTitle(next.title)
    if (next.body !== undefined) setBody(next.body)
    setStatus({ kind: "dirty" })
    clearTimeout(timer.current)
    timer.current = setTimeout(() => void persist(), AUTOSAVE_MS)
  }

  /** Applies a text change made by a shortcut and keeps the cursor where it belongs. */
  function replaceBody(value: string, start: number, end = start) {
    edit({ body: value })
    requestAnimationFrame(() => {
      const el = textarea.current
      if (!el) return
      el.focus()
      el.setSelectionRange(start, end)
    })
  }

  function format(marker: "**" | "_") {
    const el = textarea.current
    if (!el) return
    const next = wrapSelection(body, el.selectionStart, el.selectionEnd, marker)
    replaceBody(next.value, next.start, next.end)
  }

  function onBodyKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    const mod = e.metaKey || e.ctrlKey
    if (mod && !e.shiftKey && e.key.toLowerCase() === "b") {
      e.preventDefault()
      format("**")
    } else if (mod && !e.shiftKey && e.key.toLowerCase() === "i") {
      e.preventDefault()
      format("_")
    } else if (e.key === "Enter" && !mod && !e.shiftKey && !e.nativeEvent.isComposing) {
      const el = e.currentTarget
      if (el.selectionStart !== el.selectionEnd) return
      const next = continueList(body, el.selectionStart)
      if (!next) return
      e.preventDefault()
      replaceBody(next.value, next.caret)
    }
  }

  /**
   * Writing starts inside the tap itself: the textarea renders synchronously
   * (flushSync) and gets focus in the same event, the only way iOS opens the
   * keyboard. The caret goes where the preview was tapped, else to the end.
   */
  function switchView(next: "write" | "preview", caret?: number) {
    if (next === "preview") return setView("preview")
    flushSync(() => setView("write"))
    const el = textarea.current
    if (!el) return
    el.focus({ preventScroll: caret === undefined })
    const at = Math.min(caret ?? el.value.length, el.value.length)
    el.setSelectionRange(at, at)
  }

  // Safari before 26 has no field-sizing: grow the textarea with its text by hand.
  useLayoutEffect(() => {
    const el = textarea.current
    if (!el || view !== "write" || CSS.supports("field-sizing", "content")) return
    el.style.height = "auto"
    el.style.height = `${el.scrollHeight}px`
  }, [body, view])

  function checklist() {
    const el = textarea.current
    if (!el) return
    const next = toggleChecklistLine(body, el.selectionStart)
    replaceBody(next.value, next.caret)
  }

  // ⌘S saves right away; ⌘E flips between writing and preview.
  useEffect(() => {
    function onKey(e: globalThis.KeyboardEvent) {
      if (!(e.metaKey || e.ctrlKey)) return
      const key = e.key.toLowerCase()
      if (key === "s") {
        e.preventDefault()
        void persist()
      } else if (key === "e" && !e.shiftKey) {
        e.preventDefault()
        setView((v) => {
          const next = v === "write" ? "preview" : "write"
          if (next === "write") requestAnimationFrame(() => textarea.current?.focus())
          return next
        })
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [persist])

  // Leaving the page: warn on a full unload, and flush on in-app navigation.
  const unsaved = status.kind === "dirty" || status.kind === "saving" || (status.kind === "error" && id !== null)
  useEffect(() => {
    if (!unsaved) return
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener("beforeunload", onBeforeUnload)
    return () => window.removeEventListener("beforeunload", onBeforeUnload)
  }, [unsaved])

  useEffect(() => () => void persist(), [persist])

  function togglePin() {
    if (!id) return
    const next = !pinned
    setPinned(next)
    startTransition(async () => {
      const result = await pinNotes({ ids: [id], pinned: next })
      if (!result.ok) {
        setPinned(!next)
        return void toast.error(result.error)
      }
      toast.success(next ? "Pinned to Today" : "Unpinned")
    })
  }

  /** One tap: back to the list at once, Undo brings the note back here. */
  function remove() {
    if (!id) return
    clearTimeout(timer.current)
    // Nothing left to save once it's gone.
    saved.current = latest.current
    const noteId = id
    removeWithUndo({
      message: `“${title.trim() || "Note"}” deleted`,
      hide: () => {
        pendingRemovals.add(noteId)
        router.push("/app/notes", { transitionTypes: NAV_BACK })
      },
      restore: () => {
        pendingRemovals.remove(noteId)
        router.push(`/app/notes/${noteId}`)
      },
      commit: () => deleteNotes({ ids: [noteId] }),
    })
  }

  const words = countWords(body)
  const progress = taskProgress(body)

  return (
    <article className="mx-auto grid w-full max-w-3xl gap-4">
      {/* On a phone the save status gets its own line under the buttons, so a long one never pushes them off screen. */}
      <div className="flex min-h-9 flex-wrap items-center gap-x-2 gap-y-1">
        <Link
          href="/app/notes"
          transitionTypes={NAV_BACK}
          className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "-ml-2.5 text-muted-foreground")}
        >
          <ArrowLeft />
          Notes
        </Link>
        <SaveStatus status={status} timezone={props.timezone} locale={props.locale} />
        <div className="ml-auto flex items-center gap-1">
          <nav aria-label="Mode" className="segmented">
            {(["write", "preview"] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                onClick={() => switchView(v)}
                title={`${v === "write" ? "Write" : "Preview"} (⌘E)`}
                className={cn(
                  "text-small h-7 rounded-lg px-2.5 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:h-8",
                  view === v && "segment-active text-foreground",
                )}
              >
                {v === "write" ? "Write" : "Preview"}
              </button>
            ))}
          </nav>
          {id && (
            <>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon-lg"
                      onClick={togglePin}
                      aria-pressed={pinned}
                      aria-label={pinned ? "Unpin note" : "Pin note"}
                      className={cn(pinned && "text-text-accent")}
                    />
                  }
                >
                  {pinned ? <PinOff /> : <Pin />}
                </TooltipTrigger>
                <TooltipContent>{pinned ? "Unpin" : "Pin to Today"}</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon-lg"
                      onClick={remove}
                      aria-label="Delete note"
                      className="hover:text-destructive"
                    />
                  }
                >
                  <Trash2 />
                </TooltipTrigger>
                <TooltipContent>Delete — you can undo</TooltipContent>
              </Tooltip>
            </>
          )}
        </div>
      </div>

      <div className="grid gap-3">
        <label htmlFor="note-title" className="sr-only">
          Title
        </label>
        <input
          id="note-title"
          value={title}
          onChange={(e) => edit({ title: e.target.value })}
          onKeyDown={(e) => {
            // Enter in the title moves on to the body, like every notes app.
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault()
              switchView("write")
            }
          }}
          placeholder="Title"
          maxLength={200}
          autoFocus={props.mode === "create"}
          autoComplete="off"
          enterKeyHint="next"
          className="font-display w-full bg-transparent text-2xl font-semibold tracking-tight outline-none placeholder:text-muted-foreground/60 md:text-3xl"
        />

        {view === "write" ? (
          <>
            <div
              className="flex items-center gap-1 text-muted-foreground"
              role="toolbar"
              aria-label="Formatting"
              // Keep the text focused (and the phone's keyboard open) while a button is pressed.
              onMouseDown={(e) => e.preventDefault()}
            >
              <Button variant="ghost" size="icon" aria-label="Bold (⌘B)" title="Bold (⌘B)" onClick={() => format("**")} className="pointer-coarse:size-10">
                <TextBold />
              </Button>
              <Button variant="ghost" size="icon" aria-label="Italic (⌘I)" title="Italic (⌘I)" onClick={() => format("_")} className="pointer-coarse:size-10">
                <TextItalic />
              </Button>
              <Button variant="ghost" size="icon" aria-label="Checklist item" title="Checklist item" onClick={checklist} className="pointer-coarse:size-10">
                <ListChecks />
              </Button>
              <p className="text-caption ml-2 hidden text-muted-foreground pointer-fine:block">
                Markdown works. <Kbd>- [ ]</Kbd> makes a checklist, <Kbd>⌘E</Kbd> previews.
              </p>
            </div>
            <label htmlFor="note-body" className="sr-only">
              Body
            </label>
            <textarea
              ref={textarea}
              id="note-body"
              value={body}
              onChange={(e) => edit({ body: e.target.value })}
              onKeyDown={onBodyKeyDown}
              placeholder="Write anything. Markdown is fine; “- [ ] ” starts a checklist."
              className="field-sizing-content min-h-[50vh] w-full resize-none bg-transparent text-base leading-7 outline-none placeholder:text-muted-foreground/60"
            />
          </>
        ) : (
          <NotePreview
            body={body}
            onToggle={(line) => edit({ body: toggleTask(body, line) })}
            onEdit={(caret) => switchView("write", caret)}
          />
        )}
      </div>

      <footer className="text-caption flex items-center gap-2 border-t border-hairline pt-2 text-muted-foreground tabular-nums">
        <span>
          {words} {words === 1 ? "word" : "words"}
        </span>
        {progress && (
          <span>
            · {progress.done} of {progress.total} done
          </span>
        )}
      </footer>

      {id && (
        <NotePublishing
          noteId={id}
          initial={props.mode === "edit" ? props.initialPublishing : unpublished}
          timezone={props.timezone}
        />
      )}
    </article>
  )
}

function SaveStatus({ status, timezone, locale }: { status: Status; timezone: string; locale: string }) {
  const text = (() => {
    switch (status.kind) {
      case "draft":
        return "Saves as you type once it has a title"
      case "dirty":
        return "Unsaved changes"
      case "saving":
        return "Saving…"
      case "saved":
        return `Saved ${new Intl.DateTimeFormat(locale, {
          timeZone: timezone,
          day: "numeric",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
        }).format(new Date(status.at))}`
      case "local":
        return "Saved on this device · syncs when you're online"
      case "error":
        return status.message
    }
  })()

  return (
    <p
      role="status"
      aria-live="polite"
      className={cn(
        "text-caption min-w-0 truncate text-muted-foreground max-sm:order-last max-sm:hidden max-sm:basis-full",
        status.kind === "error" && "text-destructive max-sm:block max-sm:whitespace-normal",
        status.kind === "local" && "max-sm:block",
      )}
    >
      {text}
    </p>
  )
}
