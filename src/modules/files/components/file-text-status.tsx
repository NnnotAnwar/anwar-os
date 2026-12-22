"use client"

import { useEffect, useState, useTransition } from "react"
import { toast } from "sonner"
import { Refresh } from "@/components/icons"
import { Button } from "@/components/ui/button"
import { safeAction } from "@/lib/optimistic"
import { cn } from "@/lib/utils"
import { PERSONAL_REASON, textStatusLine, type FileTextState } from "../lib/text-search"
import { getFileText, rerunFileText } from "../server-actions"

/** Checks again this often while the text is being read; gives up after a while (the page shows it next time). */
const POLL_MS = 2500
const POLL_FOR_MS = 5 * 60 * 1000

/**
 * The file's text for search by contents: "Text extracted ✓ · Read with OCR ·
 * 2 pages", "Not indexed · Personal document", and Re-run. While the
 * background indexer has it, the line follows along.
 */
export function FileTextStatus({ fileId, initial, readable }: { fileId: string; initial: FileTextState | null; readable: boolean }) {
  const [state, setState] = useState(initial)
  const [busy, startBusy] = useTransition()
  const pending = state?.status === "pending"

  useEffect(() => {
    if (!pending) return
    const until = Date.now() + POLL_FOR_MS
    let stop = false
    const timer = setInterval(async () => {
      if (stop || Date.now() > until) return clearInterval(timer)
      const result = await getFileText({ id: fileId })
      if (!stop && result.ok) setState(result.value)
    }, POLL_MS)
    return () => {
      stop = true
      clearInterval(timer)
    }
  }, [pending, fileId])

  function rerun() {
    startBusy(async () => {
      const result = await safeAction(() => rerunFileText({ id: fileId }))
      if (!result.ok) return void toast.error(result.error)
      setState(result.value)
    })
  }

  const line = textStatusLine(state)
  // Personal documents (in Documents) are never read: nothing to re-run.
  const personal = state?.status === "skipped" && state.reason === PERSONAL_REASON
  const canRerun = readable && !pending && !personal

  return (
    <section aria-labelledby="file-text-heading" className="glass grid gap-2 rounded-xl p-4" data-testid="file-text">
      <h2 id="file-text-heading" className="text-meta text-muted-foreground">
        Text in this file
      </h2>
      <div className="flex min-w-0 items-start gap-3">
        <p className="grid min-w-0 flex-1 gap-0.5" role="status" aria-live="polite">
          <span
            className={cn(
              "text-body-strong",
              line.tone === "ok" && "text-emerald-700 dark:text-emerald-400",
              line.tone === "bad" && "text-destructive",
              pending && "animate-pulse motion-reduce:animate-none",
            )}
          >
            {line.label}
          </span>
          <span className="text-caption break-words text-muted-foreground">{line.detail}</span>
        </p>
        {canRerun && (
          <Button type="button" variant="outline" size="sm" className="min-h-11 shrink-0 md:min-h-8" onClick={rerun} disabled={busy}>
            <Refresh className={cn(busy && "animate-spin motion-reduce:animate-none")} />
            Re-run
          </Button>
        )}
      </div>
      <p className="text-caption text-muted-foreground">
        {personal
          ? "Files in Documents are never read, so the numbers on IDs and passports stay out of search."
          : readable
            ? "Search finds this file by the words in it. Text is read on this server (OCR for scans and photos); nothing is sent elsewhere."
            : "Only PDFs, images (PNG, JPEG, WebP, GIF) and plain text files are read."}
      </p>
    </section>
  )
}
