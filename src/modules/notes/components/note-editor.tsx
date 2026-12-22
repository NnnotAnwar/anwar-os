"use client"

import { useCallback, useEffect, useImperativeHandle, useRef, useState, useTransition, type Ref } from "react"
import dynamic from "next/dynamic"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { ArrowLeft, FilePlus, MoveInto, Pin, PinOff, Trash2 } from "@/components/icons"
import { NAV_BACK } from "@/components/motion"
import { pendingRemovals } from "@/components/list/pending"
import { Button, buttonVariants } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { amendQueued, onItemSynced, queueCapture } from "@/lib/offline/client"
import { safeAction } from "@/lib/optimistic"
import { removeWithUndo } from "@/lib/undo-toast"
import { useCloseOnHide } from "@/lib/use-close-on-hide"
import { cn } from "@/lib/utils"
import { shouldFollowServer } from "@/lib/use-autosave"
import { titleFromBody } from "../lib/title"
import { countWords, taskProgress } from "../lib/checklist"
import { createNote, deleteNotes, pinNotes, restoreNote, saveNote } from "../server-actions"
import type { BlockEditorHandle } from "./block-editor"
import { AddCoverButton, NoteCover, useNoteCover } from "./note-cover"
import { AddIconButton, NoteIcon } from "./note-icon"
import { NoteMove } from "./note-move"
import type { PageLink } from "../schema"
import { NotePreview } from "./note-preview"
import { NotePublishing, type Publishing } from "./note-publishing"
import { useOutbox } from "@/components/offline/use-outbox"

type Props = {
  timezone: string
  locale: string
} & (
  | {
      mode: "create"
      /** A page made inside another one: that page, with the pages it sits in first. */
      parentTrail?: PageLink[]
    }
  | {
      mode: "edit"
      id: string
      initialTitle: string
      initialBody: string
      initialPinned: boolean
      initialIcon: string
      initialCoverFileId: string | null
      /** Where it sits (current: these follow a move, via a refresh). */
      parentId: string | null
      ancestors: PageLink[]
      pagesInside: PageLink[]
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
  /** Moved to the trash (here or elsewhere) while open: nothing saves until it's restored. */
  | { kind: "trashed" }

const AUTOSAVE_MS = 800

// BlockNote is big and browser-only: it loads on its own, with the note shown as text meanwhile.
// If it can't load (offline, before its code was ever saved on this device), a plain text
// field takes its place, so writing never depends on it.
const BlockEditor = dynamic(() => import("./block-editor").catch(() => ({ default: PlainBody })), { ssr: false })

/** The fallback body: Markdown typed as is. */
function PlainBody({
  initialBody,
  onChange,
  onReady,
  ref,
}: {
  initialBody: string
  onChange: (body: string) => void
  onReady?: () => void
  ref?: Ref<BlockEditorHandle>
}) {
  const field = useRef<HTMLTextAreaElement>(null)
  const ready = useRef(onReady)
  useEffect(() => ready.current?.(), [])
  useImperativeHandle(ref, () => ({
    focusStart: () => field.current?.focus(),
    caret: () => (field.current && document.activeElement === field.current ? field.current.selectionStart : null),
    restoreCaret: (at) => {
      field.current?.focus()
      field.current?.setSelectionRange(at, at)
    },
  }))
  return (
    <textarea
      ref={field}
      id="note-body"
      aria-label="Body"
      defaultValue={initialBody}
      onChange={(e) => onChange(e.target.value)}
      placeholder="Write anything. Markdown is fine; “- [ ] ” starts a checklist."
      className="field-sizing-content min-h-[50svh] w-full resize-none bg-transparent text-base leading-7 outline-none placeholder:text-muted-foreground"
    />
  )
}

/**
 * One editor for new and existing notes. Everything autosaves: a new note is
 * created as soon as it has a title (or its first line becomes one), and the URL switches to it in place
 * (history.replaceState) so the editor never remounts mid-sentence.
 *
 * The body is a block editor (./block-editor, BlockNote): what you see is
 * what you get, tap anywhere to write (the keyboard opens on that tap), boxes
 * tick in place. It still saves Markdown, and blocks you didn't touch are
 * saved exactly as they were (lib/blocks.ts).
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
  const [icon, setIcon] = useState(props.mode === "edit" ? props.initialIcon : "")
  const [iconOpen, setIconOpen] = useState(false)
  const [moveOpen, setMoveOpen] = useState(false)
  useCloseOnHide(iconOpen || moveOpen, () => {
    setIconOpen(false)
    setMoveOpen(false)
  })
  const trail = props.mode === "edit" ? props.ancestors : (props.parentTrail ?? [])
  const parentId = props.mode === "edit" ? props.parentId : (props.parentTrail?.at(-1)?.id ?? null)
  const cover = useNoteCover(id, props.mode === "edit" ? props.initialCoverFileId : null)
  /** The block editor has loaded and drawn the note (until then it shows as text). */
  const [editorReady, setEditorReady] = useState(false)
  const [status, setStatus] = useState<Status>(
    props.mode === "edit" ? { kind: "saved", at: props.initialUpdatedAt } : { kind: "draft" },
  )
  const [pending, startTransition] = useTransition()
  const blocks = useRef<BlockEditorHandle>(null)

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

  // Following the server: the page brings a newer copy (a refresh, or Back to
  // this kept-alive page) after the note changed elsewhere (MCP, a bot, another
  // tab). It replaces what's shown only while nothing here is unsaved, so the
  // next save can't put the old text back and typing is never interrupted.
  const server =
    props.mode === "edit"
      ? { at: props.initialUpdatedAt, title: props.initialTitle, body: props.initialBody, pinned: props.initialPinned, icon: props.initialIcon }
      : null
  const serverAt = server?.at ?? null
  const serverRef = useRef(server)
  const statusRef = useRef(status)
  useEffect(() => {
    serverRef.current = server
    statusRef.current = status
  })
  /** The newest server copy this editor knows: the one it opened with, one it followed, or its own last save. */
  const knownAt = useRef(serverAt)
  /** Bumped to load a new copy of the text into the body editor. */
  const [bodyCopy, setBodyCopy] = useState(0)
  /** Where the caret was in the text the new copy replaced. */
  const caretAt = useRef<number | null>(null)
  const follow = useCallback(() => {
    const copy = serverRef.current
    if (!copy || statusRef.current.kind === "trashed") return
    const unsaved =
      inFlight.current !== null ||
      queued.current ||
      editItem.current !== null ||
      latest.current.title !== saved.current.title ||
      latest.current.body !== saved.current.body
    if (!shouldFollowServer({ serverAt: copy.at, knownAt: knownAt.current, unsaved })) return
    knownAt.current = copy.at
    if (copy.body !== latest.current.body) {
      // The block editor reads its text once: a new copy loads it afresh, the caret kept in the same block.
      caretAt.current = blocks.current?.caret() ?? null
      setBody(copy.body)
      setBodyCopy((n) => n + 1)
    }
    latest.current = { title: copy.title, body: copy.body }
    saved.current = latest.current
    setTitle(copy.title)
    setPinned(copy.pinned)
    setIcon(copy.icon)
    setStatus({ kind: "saved", at: copy.at })
  }, [])
  useEffect(follow, [follow, serverAt])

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
    // A new note written straight into the body, with no title: its first line
    // becomes the title (shown in the field), so it still saves.
    if (!idRef.current && !latest.current.title.trim()) {
      const derived = titleFromBody(latest.current.body)
      if (derived) {
        latest.current = { ...latest.current, title: derived }
        setTitle(derived)
      }
    }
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
          if (!(await amendQueued(noteId, { ...snapshot, parentId }))) return false
        } else {
          await queueCapture("note", { ...snapshot, parentId }, noteId)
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
          : await createNote({ id: newId.current!, ...snapshot, parentId })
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
        setStatus(!("id" in result) && result.trashed ? { kind: "trashed" } : { kind: "error", message: result.error })
        return
      }
      saved.current = snapshot
      if (!knownAt.current || Date.parse(result.updatedAt) > Date.parse(knownAt.current)) knownAt.current = result.updatedAt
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
      // A copy saved elsewhere may have come in while this one was on its way.
      follow()
    })
    return inFlight.current
  }, [adopt, setId, parentId, follow])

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

  // ⌘S saves right away.
  useEffect(() => {
    function onKey(e: globalThis.KeyboardEvent) {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "s") return
      e.preventDefault()
      void persist()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [persist])

  // Leaving the page: warn on a full unload, and flush on in-app navigation.
  const unsaved =
    status.kind === "dirty" || status.kind === "saving" || status.kind === "trashed" || (status.kind === "error" && id !== null)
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
      const result = await safeAction(() => pinNotes({ ids: [id], pinned: next }))
      if (!result.ok) {
        setPinned(!next)
        return void toast.error(result.error)
      }
      toast.success(next ? "Pinned to Today" : "Unpinned")
    })
  }

  /** Out of the trash, then whatever was typed meanwhile is saved. */
  function restore() {
    if (!id) return
    startTransition(async () => {
      const result = await safeAction(() => restoreNote({ id }))
      if (!result.ok) return void toast.error(result.error)
      setStatus({ kind: "dirty" })
      await persist()
      toast.success("Restored from the trash")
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
      message: `“${title.trim() || "Note"}” moved to the trash`,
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
      {/* The title field is the visible heading; screen readers get a page heading too. */}
      <h1 className="sr-only">Note</h1>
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
                  render={<Button variant="ghost" size="icon-lg" onClick={() => setMoveOpen(true)} aria-label="Move to another page" />}
                >
                  <MoveInto />
                </TooltipTrigger>
                <TooltipContent>Move to…</TooltipContent>
              </Tooltip>
              <NoteMove
                noteId={id}
                parentId={parentId}
                open={moveOpen}
                onOpenChange={setMoveOpen}
                onMoved={() => router.refresh()}
              />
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
                <TooltipContent>Move to the trash</TooltipContent>
              </Tooltip>
            </>
          )}
        </div>
      </div>

      {status.kind === "trashed" && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-sm"
        >
          <p className="min-w-0 flex-1">
            <span className="font-medium">This note is in the trash.</span>{" "}
            <span className="text-muted-foreground">What you type here is kept on this page and saved once you restore it.</span>
          </p>
          <Button size="sm" onClick={restore} disabled={pending}>
            Restore
          </Button>
        </div>
      )}

      <div className="group/look grid gap-3">
        {trail.length > 0 && (
          <nav aria-label="Pages it sits in" className="text-caption -mb-1 flex min-w-0 flex-wrap items-center gap-x-1 text-muted-foreground">
            {trail.map((page, i) => (
              <span key={page.id} className="flex min-w-0 items-center gap-1">
                {i > 0 && <span aria-hidden>/</span>}
                {/* Truncates inside, so the link's taller touch area isn't clipped. */}
                <Link href={`/app/notes/${page.id}`} className="relative flex min-w-0 max-w-48 rounded touch-target hover:text-foreground hover:underline">
                  <span className="truncate">
                    {page.icon && `${page.icon} `}
                    {page.title}
                  </span>
                </Link>
              </span>
            ))}
          </nav>
        )}
        <div className="grid gap-1">
          {cover.fileId && (
            <NoteCover fileId={cover.fileId} busy={cover.busy} onChange={cover.pick} onRemove={() => void cover.remove()} />
          )}
          {icon && (
            <button
              type="button"
              onClick={() => setIconOpen(true)}
              aria-label={`Icon ${icon}. Change it`}
              className={cn(
                "-ml-1 justify-self-start rounded-lg px-1 text-5xl leading-tight outline-none hover:bg-secondary focus-visible:ring-3 focus-visible:ring-ring/50",
                cover.fileId && "relative -mt-10 ml-3",
              )}
            >
              {icon}
            </button>
          )}
          {(!icon || !cover.fileId) && (
            // On a mouse they show while the pointer is over the note's head; on touch always.
            // A new note keeps their room before it's saved, so the title doesn't jump when it is.
            <div
              className={cn(
                "-ml-2.5 flex gap-1 transition-opacity pointer-fine:opacity-0 pointer-fine:group-hover/look:opacity-100 pointer-fine:focus-within:opacity-100",
                !id && "invisible",
              )}
            >
              {!icon && <AddIconButton onClick={() => setIconOpen(true)} />}
              {!cover.fileId && <AddCoverButton busy={cover.busy} onClick={cover.pick} />}
            </div>
          )}
          {cover.picker}
          {id && <NoteIcon noteId={id} icon={icon} onChange={setIcon} open={iconOpen} onOpenChange={setIconOpen} />}
        </div>
        <label htmlFor="note-title" className="sr-only">
          Title
        </label>
        {/* A textarea so a long title wraps instead of running out of sight on a phone. */}
        <textarea
          id="note-title"
          value={title}
          onChange={(e) => edit({ title: e.target.value.replace(/\n/g, " ") })}
          onKeyDown={(e) => {
            // Enter in the title moves on to the body, like every notes app.
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault()
              blocks.current?.focusStart()
            }
          }}
          placeholder="Title"
          maxLength={200}
          rows={1}
          autoFocus={props.mode === "create"}
          autoComplete="off"
          enterKeyHint="next"
          className="font-display field-sizing-content w-full resize-none bg-transparent text-2xl leading-tight font-semibold tracking-tight outline-none placeholder:text-muted-foreground/80 md:text-3xl"
        />

        <div className="relative min-h-[50svh]">
          {!editorReady && <NotePreview body={body} />}
          <div className={cn(!editorReady && "absolute inset-x-0 top-0 opacity-0")}>
            <BlockEditor
              key={bodyCopy}
              ref={blocks}
              initialBody={initial.body}
              onChange={(next) => edit({ body: next })}
              onReady={() => {
                setEditorReady(true)
                const at = caretAt.current
                caretAt.current = null
                if (at !== null) requestAnimationFrame(() => blocks.current?.restoreCaret(at))
              }}
            />
          </div>
        </div>
      </div>

      {props.mode === "edit" && props.pagesInside.length > 0 && (
        <section aria-labelledby="pages-inside" className="grid gap-1">
          <h2 id="pages-inside" className="text-eyebrow text-muted-foreground">
            Pages inside
          </h2>
          <ul className="grid">
            {props.pagesInside.map((page) => (
              <li key={page.id}>
                <Link
                  href={`/app/notes/${page.id}`}
                  className="-mx-2 flex min-h-10 items-center gap-2 rounded-lg px-2 outline-none hover:bg-secondary focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <span aria-hidden className="w-5 text-center">
                    {page.icon || "📄"}
                  </span>
                  <span className="truncate underline decoration-hairline underline-offset-4">{page.title}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <footer className="text-caption flex items-center gap-2 border-t border-hairline pt-2 text-muted-foreground tabular-nums">
        <span>
          {words} {words === 1 ? "word" : "words"}
        </span>
        {progress && (
          <span>
            · {progress.done} of {progress.total} done
          </span>
        )}
        {id && (
          <Link
            href={`/app/notes/new?parent=${id}`}
            className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "-mr-2 ml-auto text-muted-foreground")}
          >
            <FilePlus />
            Page inside
          </Link>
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
      case "trashed":
        return "In the trash · not saved"
    }
  })()

  // A phone gets a short word next to "Notes", so a new untitled note still
  // says it isn't saved. An error or an offline save keeps its full sentence
  // on a line of its own under the buttons.
  const ownLine = status.kind === "error" || status.kind === "local"
  const short = (() => {
    switch (status.kind) {
      case "draft":
        return "Not saved · add a title"
      case "dirty":
        return "Unsaved"
      case "saving":
        return "Saving…"
      case "saved":
        return "Saved"
      case "trashed":
        return "Not saved"
      default:
        return text
    }
  })()

  return (
    <p
      role="status"
      aria-live="polite"
      className={cn(
        "text-caption min-w-0 truncate text-muted-foreground",
        ownLine && "max-sm:order-last max-sm:basis-full",
        status.kind === "error" && "text-destructive max-sm:whitespace-normal",
        status.kind === "trashed" && "text-destructive",
      )}
    >
      {ownLine ? (
        text
      ) : (
        <>
          <span className="max-sm:hidden">{text}</span>
          <span className="sm:hidden">{short}</span>
        </>
      )}
    </p>
  )
}
