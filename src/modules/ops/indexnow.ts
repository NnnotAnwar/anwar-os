import "server-only"
import { desc, eq, inArray, notInArray, sql } from "drizzle-orm"
import { asViewer, requireViewer } from "@/core/auth"
import { opsIndexnowRuns as runs, opsIndexnowUrls as urls, type OpsIndexnowTrigger } from "@/db/schema"
import {
  INDEXNOW_COOLDOWN_MS,
  INDEXNOW_KEY_PATH,
  describeIndexNowStatus,
  indexNowEnabled,
  planIndexNow,
  submitIndexNow,
  toIndexNowEntries,
  toPaths,
} from "@/lib/indexnow"
import { sitemapEntries } from "@/lib/sitemap"
import { loadSitemapInput } from "@/lib/sitemap-data"
import type { IndexNowRun, IndexNowState } from "./lib/indexnow-view"

// IndexNow sync: compare the sitemap with what IndexNow was last told
// (ops_indexnow_urls) and submit the difference to api.indexnow.org, which
// shares it with Bing, Seznam, Yandex, Naver and the rest. Runs:
//   - after each deploy (infra/deploy.sh → POST /api/internal/indexnow/sync),
//     so new pages that come with the code (a new tool) are announced;
//   - a few minutes after public content changed (lib/indexnow-queue.ts).
// Always as the site owner (the internal API's actAs). Production on the real
// host only (indexNowEnabled). A failed submission leaves the record alone, so
// the next run sends the same URLs again; a 429 pauses everything for an hour.
// Ops → Server shows the last run (getIndexNowState).

/** Runs kept for Ops. */
const KEEP_RUNS = 20
/** Paths kept per run, for the tile's "what was sent". */
const KEEP_PATHS = 50

export type { IndexNowRun, IndexNowState }

export type IndexNowSyncResult =
  | { status: "skipped"; reason: "disabled" | "cooldown" | "unchanged"; tracked?: number; until?: string }
  | { status: "ok"; httpStatus: number; urls: number; paths: string[] }
  | { status: "failed"; httpStatus: number | null; urls: number; error: string }

export type IndexNowSyncOptions = {
  /** Tests only: submit outside production. */
  enabled?: boolean
  fetchImpl?: typeof fetch
  now?: Date
}

function toRun(r: typeof runs.$inferSelect): IndexNowRun {
  return {
    at: r.createdAt.toISOString(),
    trigger: r.trigger,
    status: r.status,
    httpStatus: r.httpStatus,
    statusText: r.httpStatus == null ? "No answer" : describeIndexNowStatus(r.httpStatus),
    urlCount: r.urlCount,
    paths: r.paths,
    error: r.error,
  }
}

// One sync at a time per process: a deploy's and a content change's syncs
// would otherwise both send the same URLs.
const holder = globalThis as typeof globalThis & { __anwarIndexNowSync?: Promise<unknown> }

/** Never throws for IndexNow's sake; a database failure does reject (the caller logs it). */
export function syncIndexNow(trigger: OpsIndexnowTrigger, options: IndexNowSyncOptions = {}): Promise<IndexNowSyncResult> {
  const previous = holder.__anwarIndexNowSync ?? Promise.resolve()
  const next = previous.catch(() => {}).then(() => runSync(trigger, options))
  holder.__anwarIndexNowSync = next.catch(() => {})
  return next
}

async function runSync(trigger: OpsIndexnowTrigger, options: IndexNowSyncOptions): Promise<IndexNowSyncResult> {
  if (!(options.enabled ?? indexNowEnabled())) return { status: "skipped", reason: "disabled" }
  const now = options.now ?? new Date()

  const [last] = await asViewer((tx) => tx.select().from(runs).orderBy(desc(runs.createdAt)).limit(1))
  if (last?.httpStatus === 429 && now.getTime() - last.createdAt.getTime() < INDEXNOW_COOLDOWN_MS) {
    return { status: "skipped", reason: "cooldown", until: new Date(last.createdAt.getTime() + INDEXNOW_COOLDOWN_MS).toISOString() }
  }

  // Not tolerant: a section that failed to load would read as "every page in it was removed".
  const input = await loadSitemapInput({ tolerant: false })
  // No deploy date: pages that only change with the code have no lastmod here,
  // so they're sent when new, not after every deploy (planIndexNow).
  const current = toIndexNowEntries(sitemapEntries({ ...input, deployedAt: null }))
  const record = await asViewer((tx) => tx.select({ url: urls.url, lastmod: urls.lastmod }).from(urls))
  const plan = planIndexNow(current, record)
  if (plan.urls.length === 0) return { status: "skipped", reason: "unchanged", tracked: current.length }

  const result = await submitIndexNow(input.origin, plan.urls, options.fetchImpl)
  const paths = toPaths(plan.urls)

  await asViewer(async (tx) => {
    if (result.ok) {
      for (const entry of plan.upsert) {
        await tx
          .insert(urls)
          .values({ url: entry.url, lastmod: entry.lastmod, submittedAt: now })
          .onConflictDoUpdate({ target: [urls.ownerId, urls.url], set: { lastmod: entry.lastmod, submittedAt: now } })
      }
      if (plan.remove.length) await tx.delete(urls).where(inArray(urls.url, plan.remove))
    }
    await tx.insert(runs).values({
      trigger,
      status: result.ok ? "ok" : "failed",
      httpStatus: result.status,
      urlCount: plan.urls.length,
      paths: paths.slice(0, KEEP_PATHS),
      error: result.ok ? null : result.error.slice(0, 1000),
      createdAt: now,
    })
    const keep = await tx.select({ id: runs.id }).from(runs).orderBy(desc(runs.createdAt)).limit(KEEP_RUNS)
    await tx.delete(runs).where(notInArray(runs.id, keep.map((k) => k.id)))
  })

  if (result.ok) {
    console.info(`indexnow: ${trigger}: sent ${plan.urls.length} URL(s), ${result.status}`)
    return { status: "ok", httpStatus: result.status, urls: plan.urls.length, paths }
  }
  console.warn(`indexnow: ${trigger}: ${plan.urls.length} URL(s) not accepted: ${result.error}`)
  return { status: "failed", httpStatus: result.status, urls: plan.urls.length, error: result.error }
}

/** For Ops → Server → Search engines. Owner only. */
export async function getIndexNowState(): Promise<IndexNowState> {
  const viewer = await requireViewer()
  if (viewer.role !== "owner") throw new Error("Only the owner can see IndexNow submissions.")
  return asViewer(async (tx) => {
    const [latest] = await tx.select().from(runs).orderBy(desc(runs.createdAt)).limit(1)
    const [lastOk] =
      !latest || latest.status === "ok"
        ? []
        : await tx.select().from(runs).where(eq(runs.status, "ok")).orderBy(desc(runs.createdAt)).limit(1)
    const [{ n } = { n: 0 }] = await tx.select({ n: sql<number>`count(*)::int` }).from(urls)
    return {
      enabled: indexNowEnabled(),
      keyPath: INDEXNOW_KEY_PATH,
      latest: latest ? toRun(latest) : null,
      lastOk: lastOk ? toRun(lastOk) : null,
      tracked: n,
    }
  })
}
