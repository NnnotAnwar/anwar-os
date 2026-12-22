"use client"

import { useEffect, useState } from "react"
import { toast } from "sonner"
import { FileText, Refresh } from "@/components/icons"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { textProgress, type TextOverview } from "@/modules/files/lib/text-search"
import { getTextOverview, indexExistingFiles } from "@/modules/files/server-actions"
import type { Level } from "../lib/server"
import { Tile } from "./server-panel"

const count = (n: number) => new Intl.NumberFormat("en").format(n)
const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`

/** While files wait, the tile checks again this often. */
const POLL_MS = 3000

export function textSearchLevel(o: TextOverview): Level {
  if (o.total === 0) return "unknown"
  if (o.failed > 0 || o.missing > 0) return "warn"
  return "ok"
}

/**
 * Ops → Server → Text search: how many files have had their text read for
 * search by contents (PDF text, OCR of scans and photos), the backfill for
 * files uploaded before it existed, and Retry for the ones that failed.
 * Follows the background indexer while it works.
 */
export function TextSearchTile({ initial }: { initial: TextOverview }) {
  const [o, setO] = useState(initial)
  // Coming back to the kept-alive page brings a new snapshot from the server: take it over.
  const [snapshot, setSnapshot] = useState(initial)
  if (snapshot !== initial) {
    setSnapshot(initial)
    setO(initial)
  }
  const [busy, setBusy] = useState<"backfill" | "retry" | null>(null)
  const working = o.pending > 0

  useEffect(() => {
    if (!working) return
    let stop = false
    const timer = setInterval(async () => {
      const result = await getTextOverview()
      if (!stop && result.ok) setO(result.value)
    }, POLL_MS)
    return () => {
      stop = true
      clearInterval(timer)
    }
  }, [working])

  async function queue(retryFailed: boolean) {
    setBusy(retryFailed ? "retry" : "backfill")
    const result = await indexExistingFiles({ retryFailed })
    const next = await getTextOverview()
    setBusy(null)
    if (!result.ok) return void toast.error(result.error)
    if (next.ok) setO(next.value)
    const { queued, retried } = result.value
    toast.success(queued || retried ? `Queued ${plural(queued + retried, "file")}: reading them in the background` : "Nothing new to read")
  }

  const done = o.total - o.pending - o.missing
  const progress = textProgress(o)

  return (
    <Tile icon={FileText} title="Text search" level={textSearchLevel(o)}>
      <div className="grid gap-3" data-testid="text-search">
        {o.total === 0 ? (
          <p className="text-meta text-muted-foreground">No files yet. Text in uploaded PDFs, scans and photos is read in the background.</p>
        ) : (
          <>
            <p className="text-metric tabular-nums">
              {count(done)} <span className="text-meta text-muted-foreground">of {plural(o.total, "file")} read</span>
            </p>
            {(working || o.missing > 0) && (
              <div
                role="progressbar"
                aria-label="Files read"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(progress * 100)}
                className="h-1.5 overflow-hidden rounded-full bg-track"
              >
                <div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${progress * 100}%` }} />
              </div>
            )}
            <dl className="text-caption grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-muted-foreground">
              <dt>Indexed</dt>
              <dd className="tabular-nums">{plural(o.indexed, "file")}</dd>
              {o.pending > 0 && (
                <>
                  <dt>Waiting</dt>
                  <dd className={cn("tabular-nums", o.running && "animate-pulse motion-reduce:animate-none")}>
                    {plural(o.pending, "file")}
                    {o.running ? " · reading now" : ""}
                  </dd>
                </>
              )}
              {o.failed > 0 && (
                <>
                  <dt>Failed</dt>
                  <dd className="tabular-nums text-destructive">{plural(o.failed, "file")}</dd>
                </>
              )}
              <dt>Skipped</dt>
              <dd className="min-w-0 tabular-nums">{plural(o.skipped, "file")} · personal documents, other types, too large</dd>
              {o.missing > 0 && (
                <>
                  <dt>Not read</dt>
                  <dd className="min-w-0 tabular-nums text-warning-text">{plural(o.missing, "file")} from before text search</dd>
                </>
              )}
            </dl>
          </>
        )}
        <p className="text-caption text-muted-foreground">
          Read on this server: PDF text, and OCR (Czech, English, Russian) for scans and photos. Files in Documents are never read.
        </p>
        {(o.missing > 0 || o.failed > 0) && (
          <div className="flex flex-wrap gap-2">
            {o.missing > 0 && (
              <Button variant="outline" size="sm" className="min-h-11 md:min-h-8" onClick={() => queue(false)} disabled={busy !== null}>
                <FileText />
                {busy === "backfill" ? "Queuing…" : "Index existing files"}
              </Button>
            )}
            {o.failed > 0 && (
              <Button variant="ghost" size="sm" className="min-h-11 md:min-h-8" onClick={() => queue(true)} disabled={busy !== null}>
                <Refresh className={cn(busy === "retry" && "animate-spin motion-reduce:animate-none")} />
                Retry failed
              </Button>
            )}
          </div>
        )}
      </div>
    </Tile>
  )
}
