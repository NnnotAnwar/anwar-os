import "server-only"
import { and, eq, sql } from "drizzle-orm"
import { actAs, asViewer, loadViewer } from "@/core/auth"
import { db, withoutApiToken, type Tx } from "@/db"
import { filesFiles, filesText } from "@/db/schema"
import { recordError } from "@/modules/ops/errors"
import { extractText, SkipFileError } from "./lib/extract"
import { createOcrEngine, OcrTimeoutError, type OcrEngine } from "./lib/ocr"
import { getObjectBytes, ObjectTooLargeError, storageConfigured } from "./lib/s3"
import { NOT_READ_REASON, PERSONAL_REASON, TEXT_LIMITS, textKind } from "./lib/text-search"
import { formatBytes } from "./lib/validation"

// The background indexer for text search inside files. Work is a row in
// files_text with status "pending": made by an upload (confirmUpload), by
// "Re-run" on a file, or by the backfill (Ops → Server → Text search). The
// indexer runs in this server process, never in the request that asked for
// it: queueFileText() starts it (or tells a running one to look again) and
// returns at once. It reads one file at a time, as that file's owner (actAs +
// RLS), so a crash, a timeout or a huge scan costs one file, never an upload.
//
// After a restart, src/instrumentation.ts calls queueFileText() once, and the
// indexer takes over whatever was pending (claims older than 15 minutes
// included: a run that died). A file that keeps failing is given up on after
// TEXT_LIMITS.maxAttempts runs.

type State = { running: boolean; again: boolean }

// One indexer per server process. Next may load this module in more than one
// bundle (server actions, route handlers, instrumentation), so it lives on globalThis.
const holder = globalThis as typeof globalThis & { __anwarFileText?: State }
const state = () => (holder.__anwarFileText ??= { running: false, again: false })

/** Whether the indexer is working right now, in this process. */
export function fileTextRunning(): boolean {
  return state().running
}

/** Starts the indexer if it isn't running, or makes the running one look for new work. Never throws, never waits. */
export function queueFileText(): void {
  const s = state()
  if (s.running) {
    s.again = true
    return
  }
  s.running = true
  // Outside the calling request's API token context, and after it has answered.
  withoutApiToken(() => {
    const timer = setTimeout(() => void drain(), 50)
    timer.unref?.()
  })
}

/** Rounds of work until nothing is pending. Files are read one at a time. */
async function drain(): Promise<void> {
  const s = state()
  const engine = createOcrEngine()
  try {
    for (;;) {
      s.again = false
      const owners = await pendingOwners()
      let done = 0
      for (const ownerId of owners) {
        const viewer = await loadViewer(ownerId)
        if (!viewer) continue
        // A few files per owner per round, so one user's backfill can't starve another's upload.
        for (let i = 0; i < 5; i++) {
          if (!(await actAs(viewer, () => indexNextFile(engine)))) break
          done++
        }
      }
      // Nothing claimable (another process holds the rest, or there is none): stop.
      if (!done && !s.again) break
    }
  } catch (error) {
    console.error("files text: the indexer stopped", error)
    await recordError(error, { source: "web", routeType: "process", route: "files text indexer" })
  } finally {
    await engine.close()
    s.running = false
    if (s.again) queueFileText()
  }
}

async function pendingOwners(): Promise<string[]> {
  const rows = await db.execute<{ owner_id: string }>(sql`select app.files_text_pending_owners() as owner_id`)
  return rows.map((r) => r.owner_id)
}

/** startedAt is Postgres's own text for the timestamp (microseconds), so it compares exactly. */
type Claim = { fileId: string; attempts: number; startedAt: string }

/** Takes the oldest pending file (or one a dead run left behind), as the current viewer. */
async function claimNext(tx: Tx): Promise<Claim | null> {
  const rows = await tx.execute<{ file_id: string; attempts: number; started_at: string }>(sql`
    update files_text t
    set started_at = now(), attempts = t.attempts + 1
    where t.file_id = (
      select file_id from files_text
      where status = 'pending'
        and (started_at is null or started_at < now() - make_interval(mins => ${TEXT_LIMITS.staleClaimMinutes}))
      order by created_at, file_id
      limit 1
      for update skip locked
    )
    returning t.file_id, t.attempts, t.started_at::text as started_at`)
  const row = rows[0]
  return row ? { fileId: row.file_id, attempts: Number(row.attempts), startedAt: row.started_at } : null
}

type Outcome =
  | { status: "indexed"; method: "text" | "pdf" | "ocr"; content: string; pages: number | null; reason: string }
  | { status: "skipped" | "failed"; reason: string }

/** Writes what came of a claim, unless the file was re-queued (Re-run) meanwhile. Personal files never keep text. */
async function finish(claim: Claim, outcome: Outcome) {
  await asViewer(async (tx) => {
    const mine = and(eq(filesText.fileId, claim.fileId), sql`${filesText.startedAt} = ${claim.startedAt}::timestamptz`)
    if (outcome.status === "indexed") {
      const rows = await tx
        .update(filesText)
        .set({ status: "indexed", method: outcome.method, content: outcome.content, pages: outcome.pages, reason: outcome.reason, startedAt: null, extractedAt: sql`now()` })
        .where(and(mine, sql`not app.files_is_personal(${filesText.fileId})`))
        .returning({ id: filesText.fileId })
      if (rows.length) return
      // Attached to a document (or moved into Documents) while it was being read.
      outcome = { status: "skipped", reason: PERSONAL_REASON }
    }
    const skipped = outcome.status === "skipped"
    await tx
      .update(filesText)
      .set({
        status: outcome.status,
        reason: outcome.reason.slice(0, 200),
        startedAt: null,
        // A skipped file keeps no text; a failed re-run keeps what an earlier run found.
        ...(skipped ? { content: "", method: null, pages: null, extractedAt: null } : {}),
      })
      .where(mine)
  })
}

/**
 * Reads one pending file of the current viewer. False when there was nothing
 * to claim. Every way a file can go wrong ends in a status, not a throw;
 * only database trouble stops the indexer.
 */
export async function indexNextFile(engine: OcrEngine): Promise<boolean> {
  const claimed = await asViewer(async (tx) => {
    const claim = await claimNext(tx)
    if (!claim) return null
    const [file] = await tx
      .select({
        key: filesFiles.storageKey,
        mime: filesFiles.mime,
        size: filesFiles.sizeBytes,
        personal: sql<boolean>`app.files_is_personal(${filesFiles.id})`,
      })
      .from(filesFiles)
      .where(eq(filesFiles.id, claim.fileId))
    return { claim, file }
  })
  if (!claimed) return false
  const { claim, file } = claimed
  if (!file) return true // Deleted meanwhile; its row went with it.

  if (claim.attempts > TEXT_LIMITS.maxAttempts) {
    await finish(claim, { status: "failed", reason: `Gave up after ${TEXT_LIMITS.maxAttempts} tries` })
    return true
  }
  if (file.personal) {
    await finish(claim, { status: "skipped", reason: PERSONAL_REASON })
    return true
  }
  const kind = textKind(file.mime)
  if (!kind) {
    await finish(claim, { status: "skipped", reason: NOT_READ_REASON })
    return true
  }
  const maxBytes = TEXT_LIMITS.maxBytes[kind]
  if (file.size > maxBytes) {
    await finish(claim, { status: "skipped", reason: `Over the ${formatBytes(maxBytes)} limit for reading` })
    return true
  }
  if (!storageConfigured()) {
    await finish(claim, { status: "failed", reason: "File storage isn't configured" })
    return true
  }

  const signal = AbortSignal.timeout(TEXT_LIMITS.timeoutMs)
  try {
    const bytes = await getObjectBytes(file.key, maxBytes, signal)
    if (!bytes) {
      await finish(claim, { status: "failed", reason: "The file is missing from storage" })
      return true
    }
    const found = await extractText(bytes, file.mime, { ocr: engine, signal })
    await finish(claim, { status: "indexed", method: found.method, content: found.text, pages: found.pages, reason: found.note })
  } catch (error) {
    if (error instanceof SkipFileError) {
      await finish(claim, { status: "skipped", reason: error.message })
    } else if (error instanceof ObjectTooLargeError) {
      await finish(claim, { status: "skipped", reason: `Over the ${formatBytes(maxBytes)} limit for reading` })
    } else if (error instanceof OcrTimeoutError || signal.aborted) {
      await finish(claim, { status: "failed", reason: `Timed out after ${TEXT_LIMITS.timeoutMs / 60_000} minutes` })
    } else {
      console.error("files text: reading a file failed", claim.fileId, error)
      await finish(claim, { status: "failed", reason: "Couldn't read the file" })
    }
  }
  return true
}
