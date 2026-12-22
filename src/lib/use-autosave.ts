"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { GONE_MESSAGE } from "@/lib/item-gone"

/** `gone`: the item was deleted (src/lib/item-gone.ts); nothing saves after that. */
export type SaveResult = { ok: true; updatedAt: string } | { ok: false; error: string; gone?: boolean }

export type AutosaveStatus =
  | { kind: "idle" }
  | { kind: "dirty" }
  | { kind: "saving" }
  | { kind: "saved"; at: string }
  | { kind: "error"; message: string }
  /** Deleted (here, elsewhere, or by a bot) while open: edits stay on the page, nothing saves. */
  | { kind: "gone" }

/** What flush() says: saved, or why not (the same text the status line shows). */
export type FlushResult = { ok: true } | { ok: false; error: string }

const OFFLINE = "Changes weren't saved. Check your connection; they retry on the next edit."

type Options<T> = {
  initial: T
  /** Last saved time of the initial value, or null for a draft that was never saved. */
  initialSavedAt: string | null
  save: (value: T) => Promise<SaveResult>
  /** Returns a message when the value can't be saved yet (e.g. missing title), else null. */
  validate?: (value: T) => string | null
  delay?: number
  /** Bind ⌘S / Ctrl+S to save now. Use for single-editor pages only. */
  shortcut?: boolean
  /**
   * On by default: a newer server copy (a later `initialSavedAt` that this
   * editor didn't save) replaces the value while nothing here is unsaved or
   * on its way. Next keeps a page you left alive, and data can change
   * elsewhere (MCP, a bot, another tab), so without it the page shows the old
   * values and the next save quietly puts them back. Pass `false` only for an
   * editor whose `initial` can't be rebuilt from the server copy, and say why.
   */
  followServer?: boolean
  /** Called with the server's value when the editor takes it over (for state kept beside the form). */
  onFollow?: (value: T) => void
}

/**
 * Whether a server copy saved at `serverAt` should replace the editor's value:
 * only when it is newer than the last copy the editor knows (its own saves
 * included, so its own revalidations never interrupt typing) and nothing local
 * is unsaved or on its way.
 */
export function shouldFollowServer({
  serverAt,
  knownAt,
  unsaved,
}: {
  serverAt: string | null
  knownAt: string | null
  unsaved: boolean
}) {
  if (!serverAt || unsaved) return false
  return !knownAt || Date.parse(serverAt) > Date.parse(knownAt)
}

/**
 * Whether an editor has something the server doesn't: an edit not yet saved
 * (or not yet accepted), or a draft that was touched before its first save.
 */
export function hasUnsaved<T>({ latest, saved, touched }: { latest: T; saved: T | null; touched: boolean }) {
  return saved === null ? touched : JSON.stringify(latest) !== JSON.stringify(saved)
}

/**
 * The whole decision useAutosave makes when a server copy arrives. Following
 * is the default (`follow` left out); never after the item is gone, nor while
 * a save is on its way (its answer says which copy is newer).
 */
export function takesServerCopy({
  follow = true,
  gone,
  saving,
  ...rest
}: { follow?: boolean; gone: boolean; saving: boolean } & Parameters<typeof shouldFollowServer>[0]) {
  if (!follow || gone || saving) return false
  return shouldFollowServer(rest)
}

/**
 * The notes editor's save queue, generalised: edits are debounced, saves are
 * serialized, a full unload warns while something is unsaved, and in-app
 * navigation flushes on unmount.
 */
export function useAutosave<T>({
  initial,
  initialSavedAt,
  save,
  validate,
  delay = 800,
  shortcut,
  followServer = true,
  onFollow,
}: Options<T>) {
  const [value, setValue] = useState(initial)
  const [status, setStatus] = useState<AutosaveStatus>(
    initialSavedAt ? { kind: "saved", at: initialSavedAt } : { kind: "idle" },
  )

  const latest = useRef(initial)
  const saved = useRef(initialSavedAt ? initial : null)
  /** Whether update() ever ran: a never-saved draft nobody touched has nothing to save on leave. */
  const touched = useRef(false)
  /** The server said the item is gone: saving stops for good. */
  const gone = useRef(false)
  const inFlight = useRef<Promise<FlushResult> | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const saveRef = useRef(save)
  const validateRef = useRef(validate)
  /** The newest server copy this editor knows: the one it opened with, one it followed, or its own last save. */
  const knownAt = useRef(initialSavedAt)
  /** When the server copy the page has now was saved (`initialRef` holds its value). */
  const serverAt = useRef(initialSavedAt)
  const initialRef = useRef(initial)
  const followRef = useRef(followServer)
  const onFollowRef = useRef(onFollow)
  useEffect(() => {
    saveRef.current = save
    validateRef.current = validate
    initialRef.current = initial
    serverAt.current = initialSavedAt
    followRef.current = followServer
    onFollowRef.current = onFollow
  })

  /** Takes the page's server copy when it's newer than what this editor knows and nothing here is unsaved. */
  const follow = useCallback(() => {
    const at = serverAt.current
    const take = takesServerCopy({
      follow: followRef.current,
      gone: gone.current,
      saving: inFlight.current !== null,
      serverAt: at,
      knownAt: knownAt.current,
      unsaved: hasUnsaved({ latest: latest.current, saved: saved.current, touched: touched.current }),
    })
    if (!take || !at) return
    const next = initialRef.current
    knownAt.current = at
    latest.current = next
    saved.current = next
    setValue(next)
    setStatus({ kind: "saved", at })
    onFollowRef.current?.(next)
  }, [])

  useEffect(follow, [follow, followServer, initialSavedAt])

  /** Saves now. Says whether the current value is saved, or why it isn't (invalid, or the save failed). */
  const flush = useCallback(async (): Promise<FlushResult> => {
    clearTimeout(timer.current)
    while (inFlight.current) await inFlight.current
    if (gone.current) return { ok: false, error: GONE_MESSAGE }
    const snapshot = latest.current
    if (saved.current !== null && JSON.stringify(snapshot) === JSON.stringify(saved.current)) return { ok: true }
    const problem = validateRef.current?.(snapshot) ?? null
    if (problem) {
      setStatus(saved.current === null ? { kind: "idle" } : { kind: "error", message: problem })
      return { ok: false, error: problem }
    }

    setStatus({ kind: "saving" })
    const run = async (): Promise<FlushResult> => {
      try {
        const result = await saveRef.current(snapshot)
        if (!result.ok && result.gone) {
          gone.current = true
          setStatus({ kind: "gone" })
          return { ok: false, error: GONE_MESSAGE }
        }
        if (!result.ok) {
          setStatus({ kind: "error", message: result.error })
          return { ok: false, error: result.error }
        }
        saved.current = snapshot
        if (!knownAt.current || Date.parse(result.updatedAt) > Date.parse(knownAt.current)) {
          knownAt.current = result.updatedAt
        }
        setStatus(latest.current === snapshot ? { kind: "saved", at: result.updatedAt } : { kind: "dirty" })
        return { ok: true }
      } catch {
        setStatus({ kind: "error", message: OFFLINE })
        return { ok: false, error: OFFLINE }
      }
    }
    const running = run().finally(() => {
      inFlight.current = null
      // A copy saved elsewhere may have come in while this one was on its way.
      follow()
    })
    inFlight.current = running
    return running
  }, [follow])

  const update = useCallback(
    (patch: Partial<T> | ((prev: T) => T)) => {
      const next =
        typeof patch === "function" ? (patch as (prev: T) => T)(latest.current) : { ...latest.current, ...patch }
      latest.current = next
      touched.current = true
      setValue(next)
      if (gone.current) return
      setStatus({ kind: "dirty" })
      clearTimeout(timer.current)
      timer.current = setTimeout(() => void flush(), delay)
    },
    [delay, flush],
  )

  /**
   * Marks the current value as saved without sending it (e.g. before a delete).
   * Returns an undo for when the delete fails: what wasn't saved counts as
   * unsaved again and saves on the next pause.
   */
  const discard = useCallback(() => {
    clearTimeout(timer.current)
    const was = saved.current
    const discarded = latest.current
    saved.current = discarded
    return () => {
      // Taken over or saved since: nothing to give back.
      if (saved.current !== discarded) return
      saved.current = was
      if (gone.current || !hasUnsaved({ latest: latest.current, saved: was, touched: touched.current })) return
      setStatus({ kind: "dirty" })
      clearTimeout(timer.current)
      timer.current = setTimeout(() => void flush(), delay)
    }
  }, [delay, flush])

  useEffect(() => {
    if (!shortcut) return
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault()
        void flush()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [flush, shortcut])

  const unsaved = status.kind === "dirty" || status.kind === "saving" || status.kind === "error"
  useEffect(() => {
    if (!unsaved) return
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener("beforeunload", onBeforeUnload)
    return () => window.removeEventListener("beforeunload", onBeforeUnload)
  }, [unsaved])

  // Leaving flushes pending edits. A draft that was never saved and never
  // edited stays unwritten: just opening and leaving /app/now (or a page Next
  // hides and later restarts) used to save its defaults.
  useEffect(
    () => () => {
      if (saved.current !== null || touched.current) void flush()
    },
    [flush],
  )

  return { value, update, status, flush, discard }
}
