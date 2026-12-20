"use client"

import { ArrowUpRight, Search } from "@/components/icons"
import { cn } from "@/lib/utils"
import { indexNowLevel, sentPaths, triggerText, type IndexNowState } from "../lib/indexnow-view"
import { Tile } from "./server-panel"

const count = (n: number, one: string, many = `${one}s`) => `${new Intl.NumberFormat("en").format(n)} ${n === 1 ? one : many}`

/**
 * Ops → Server → Search engines: the last IndexNow submission (after a deploy
 * or a content change), which tells Bing, Seznam & co. about new and changed
 * public pages. "20 Dec, 14:02 · 12 URLs · 202". Read-only.
 */
export function IndexNowTile({ state, timezone, locale }: { state: IndexNowState; timezone: string; locale: string }) {
  const level = indexNowLevel(state)
  const { latest, lastOk, enabled, tracked, keyPath } = state
  const when = (iso: string) =>
    new Intl.DateTimeFormat(locale, { timeZone: timezone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso))
  const failed = latest?.status === "failed"

  return (
    <Tile icon={Search} title="Search engines" level={level}>
      <p className={cn("text-body-strong tabular-nums", failed && "text-destructive")} data-testid="indexnow-summary">
        {latest
          ? [when(latest.at), count(latest.urlCount, "URL"), latest.httpStatus ?? (failed ? "Failed" : null)].filter((x) => x !== null).join(" · ")
          : "Nothing sent yet"}
      </p>
      <dl className="text-caption grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-muted-foreground">
        {latest && (
          <>
            <dt>Answer</dt>
            <dd className={cn("min-w-0 break-words", failed && "text-destructive")}>{failed && latest.error ? latest.error : latest.statusText}</dd>
            <dt>When</dt>
            <dd className="min-w-0">{triggerText(latest.trigger)}</dd>
            {latest.paths.length > 0 && (
              <>
                <dt>Sent</dt>
                <dd className="min-w-0 truncate" title={latest.paths.join("\n")}>
                  {sentPaths(latest)}
                </dd>
              </>
            )}
          </>
        )}
        {failed && lastOk && (
          <>
            <dt>Last OK</dt>
            <dd className="tabular-nums">{when(lastOk.at)}</dd>
          </>
        )}
        <dt>Known</dt>
        <dd className="tabular-nums">{count(tracked, "URL")} from the sitemap</dd>
        {!enabled && (
          <>
            <dt>Here</dt>
            <dd className="min-w-0">Off: only production on anwar-os.com submits</dd>
          </>
        )}
      </dl>
      <a
        href={keyPath}
        target="_blank"
        rel="noreferrer"
        className="text-caption inline-flex min-h-11 w-fit items-center gap-1 rounded text-text-accent outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-0"
      >
        IndexNow key file <ArrowUpRight className="size-3" />
      </a>
    </Tile>
  )
}
