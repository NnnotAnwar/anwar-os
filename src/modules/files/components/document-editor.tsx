"use client"

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Eye, Pencil, Trash2 } from "@/components/icons"
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogConfirm,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { safeAction } from "@/lib/optimistic"
import { shouldFollowServer } from "@/lib/use-autosave"
import { cn } from "@/lib/utils"
import { folderHref } from "../lib/links"
import { renderMarkdown } from "../lib/markdown"
import { createDocument, deleteDocument, saveDocument } from "../server-actions"
import type { Folder } from "../schema"
import { Breadcrumbs } from "./breadcrumbs"
import { proseClass } from "./prose"

type Props = {
  timezone: string
  locale: string
  folderId: string | null
  /** The folders above the document, for the breadcrumb trail. */
  path: Folder[]
} & (
  | { mode: "create" }
  | { mode: "edit"; id: string; initialTitle: string; initialBody: string; initialUpdatedAt: string }
)

type Status =
  | { kind: "draft" }
  | { kind: "dirty" }
  | { kind: "saving" }
  | { kind: "saved"; at: string }
  | { kind: "error"; message: string }

const AUTOSAVE_MS = 800

/**
 * Markdown document editor with autosave (same save queue as notes) and a
 * rendered view. New documents are created once they have a title, and the
 * URL switches in place so the editor never remounts mid-sentence.
 */
export function DocumentEditor(props: Props) {
  const router = useRouter()
  const initial =
    props.mode === "edit"
      ? { id: props.id, title: props.initialTitle, body: props.initialBody }
      : { id: null, title: "", body: "" }

  const [title, setTitle] = useState(initial.title)
  const [body, setBody] = useState(initial.body)
  const [id, setId] = useState<string | null>(initial.id)
  const [view, setView] = useState<"write" | "read">(props.mode === "edit" && initial.body ? "read" : "write")
  const [status, setStatus] = useState<Status>(
    props.mode === "edit" ? { kind: "saved", at: props.initialUpdatedAt } : { kind: "draft" },
  )
  const [pending, startTransition] = useTransition()

  const latest = useRef({ title: initial.title, body: initial.body })
  const saved = useRef({ title: initial.title, body: initial.body })
  const idRef = useRef<string | null>(initial.id)
  const inFlight = useRef<Promise<void> | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const { folderId } = props
  const bodyField = useRef<HTMLTextAreaElement>(null)

  // Following the server: the page brings a newer copy (a refresh, or Back to
  // this kept-alive page) after the document changed elsewhere (MCP, a bot,
  // another tab). It replaces what's shown only while nothing here is unsaved,
  // so the next save can't put the old text back and typing is never interrupted.
  const server = props.mode === "edit" ? { at: props.initialUpdatedAt, title: props.initialTitle, body: props.initialBody } : null
  const serverAt = server?.at ?? null
  const serverRef = useRef(server)
  useEffect(() => {
    serverRef.current = server
  })
  /** The newest server copy this editor knows: the one it opened with, one it followed, or its own last save. */
  const knownAt = useRef(serverAt)
  /** The caret in the body when a new copy replaced its text, put back once it's shown. */
  const caretAt = useRef<number | null>(null)
  const follow = useCallback(() => {
    const copy = serverRef.current
    const unsaved =
      inFlight.current !== null || latest.current.title !== saved.current.title || latest.current.body !== saved.current.body
    if (!copy || !shouldFollowServer({ serverAt: copy.at, knownAt: knownAt.current, unsaved })) return
    knownAt.current = copy.at
    const field = bodyField.current
    if (field && document.activeElement === field && copy.body !== latest.current.body) caretAt.current = field.selectionStart
    latest.current = { title: copy.title, body: copy.body }
    saved.current = latest.current
    setTitle(copy.title)
    setBody(copy.body)
    setStatus({ kind: "saved", at: copy.at })
  }, [])
  useEffect(follow, [follow, serverAt])
  useLayoutEffect(() => {
    const at = caretAt.current
    caretAt.current = null
    if (at !== null) bodyField.current?.setSelectionRange(at, at)
  }, [body])

  const persist = useCallback(async (): Promise<void> => {
    clearTimeout(timer.current)
    while (inFlight.current) await inFlight.current
    const snapshot = { ...latest.current }
    if (snapshot.title === saved.current.title && snapshot.body === saved.current.body) return
    if (!snapshot.title.trim()) {
      if (idRef.current) setStatus({ kind: "error", message: "A document needs a title before it can save." })
      return
    }
    setStatus({ kind: "saving" })
    const run = async () => {
      const result = idRef.current
        ? await saveDocument({ id: idRef.current, ...snapshot })
        : await createDocument({ ...snapshot, folderId })
      if (!result.ok) {
        setStatus({ kind: "error", message: result.error })
        return
      }
      saved.current = snapshot
      if (!knownAt.current || Date.parse(result.updatedAt) > Date.parse(knownAt.current)) knownAt.current = result.updatedAt
      if (!idRef.current) {
        idRef.current = result.id
        setId(result.id)
        window.history.replaceState(null, "", `/app/files/doc/${result.id}`)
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
  }, [folderId, follow])

  function edit(next: { title?: string; body?: string }) {
    latest.current = { ...latest.current, ...next }
    if (next.title !== undefined) setTitle(next.title)
    if (next.body !== undefined) setBody(next.body)
    setStatus({ kind: "dirty" })
    clearTimeout(timer.current)
    timer.current = setTimeout(() => void persist(), AUTOSAVE_MS)
  }

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault()
        void persist()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [persist])

  const unsaved = status.kind === "dirty" || status.kind === "saving" || (status.kind === "error" && id !== null)
  useEffect(() => {
    if (!unsaved) return
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener("beforeunload", onBeforeUnload)
    return () => window.removeEventListener("beforeunload", onBeforeUnload)
  }, [unsaved])

  useEffect(() => () => void persist(), [persist])

  const html = useMemo(() => (view === "read" ? renderMarkdown(body) : ""), [view, body])

  // The trail and the tab follow the title as it's typed: the server set them
  // once, as "New document" (or the old name), when the page loaded.
  const shownTitle = title.trim() || (id ? "Untitled" : "New document")
  useEffect(() => {
    document.title = `${shownTitle} · anwar.os`
  }, [shownTitle])

  function remove() {
    if (!id) return
    clearTimeout(timer.current)
    saved.current = latest.current
    startTransition(async () => {
      const result = await safeAction(() => deleteDocument({ id }))
      if (result.ok) router.push(folderHref(folderId))
      else toast.error(result.error)
    })
  }

  return (
    <>
      <Breadcrumbs path={props.path} current={shownTitle} />
      <article className="glass grid gap-4 rounded-xl p-4 sm:p-6">
        {/* The title field is the visible heading; screen readers get a page heading too. */}
        <h1 className="sr-only">Document</h1>
        <div className="flex min-h-8 flex-wrap items-center gap-2">
          <div className="segmented" role="tablist" aria-label="View">
            {(
              [
                ["write", "Write", Pencil],
                ["read", "Preview", Eye],
              ] as const
            ).map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={view === key}
                onClick={() => setView(key)}
                className={cn(
                  "text-small flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-muted-foreground outline-none pointer-coarse:min-h-11 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
                  view === key && "segment-active text-foreground",
                )}
              >
                <Icon className="size-3.5" />
                {label}
              </button>
            ))}
          </div>
          <SaveStatus status={status} timezone={props.timezone} locale={props.locale} />
          {id && (
            <AlertDialog busy={pending}>
              <AlertDialogTrigger render={<Button variant="ghost" size="icon" aria-label="Delete document" className="ml-auto max-md:size-11" />}>
                <Trash2 />
              </AlertDialogTrigger>
              <AlertDialogContent className="glass glass-menu">
                <AlertDialogHeader>
                  <AlertDialogTitle className="text-card-title">Delete “{title.trim() || "this document"}”?</AlertDialogTitle>
                  <AlertDialogDescription>The document is removed for good. This can&apos;t be undone.</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Keep document</AlertDialogCancel>
                  <AlertDialogConfirm busyLabel="Deleting…" onClick={remove}>
                    Delete document
                  </AlertDialogConfirm>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
        </div>

        <label htmlFor="doc-title" className="sr-only">
          Title
        </label>
        <input
          id="doc-title"
          value={title}
          onChange={(e) => edit({ title: e.target.value })}
          placeholder="Title"
          maxLength={200}
          autoFocus={props.mode === "create"}
          autoComplete="off"
          className="w-full bg-transparent font-display text-xl font-bold tracking-tight outline-none placeholder:text-muted-foreground/80 md:text-2xl"
        />

        {view === "write" ? (
          <>
            <label htmlFor="doc-body" className="sr-only">
              Body (markdown)
            </label>
            <textarea
              ref={bodyField}
              id="doc-body"
              value={body}
              onChange={(e) => edit({ body: e.target.value })}
              placeholder={"e.g. ## Checklist\n- [ ] Passport\n- [ ] Tickets"}
              spellCheck
              className="field-sizing-content min-h-[50svh] w-full resize-none bg-transparent font-mono text-sm leading-6 outline-none placeholder:text-muted-foreground max-md:text-base"
            />
          </>
        ) : body.trim() ? (
          <div className={proseClass} dangerouslySetInnerHTML={{ __html: html }} />
        ) : (
          <p className="text-meta text-muted-foreground">Nothing written yet. Switch to Write to start.</p>
        )}
      </article>
    </>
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
        return `Saved ${new Intl.DateTimeFormat(locale === "en" ? "en-GB" : locale, {
          timeZone: timezone,
          day: "numeric",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
          hourCycle: "h23",
        }).format(new Date(status.at))}`
      case "error":
        return status.message
    }
  })()
  return (
    <p role="status" aria-live="polite" className={cn("text-caption truncate text-muted-foreground tabular-nums", status.kind === "error" && "text-destructive")}>
      {text}
    </p>
  )
}
