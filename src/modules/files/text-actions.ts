import "server-only"
import { eq, sql } from "drizzle-orm"
import { z } from "zod"
import { asViewer } from "@/core/auth"
import { defineAction } from "@/core/module"
import type { Tx } from "@/db"
import { filesFiles, filesText } from "@/db/schema"
import { NOT_READ_REASON, PERSONAL_REASON, READABLE_TYPES, textKind, type FileTextState, type TextOverview } from "./lib/text-search"
import { emptyInput, idInput } from "./schema"
import { fileTextRunning, queueFileText } from "./text-index"

// Text search inside files: the actions behind a file's "Text" line (status,
// Re-run), the backfill tile in Ops, and the helpers the upload and move
// actions call. Reading itself happens in the background (./text-index.ts).

/** A new file's text row, in the upload's transaction: pending (the indexer reads it) or skipped by type. */
export async function addTextRow(tx: Tx, fileId: string, mime: string) {
  const readable = textKind(mime) !== null
  await tx
    .insert(filesText)
    .values({ fileId, status: readable ? "pending" : "skipped", reason: readable ? "" : NOT_READ_REASON })
    .onConflictDoNothing()
  return readable
}

/**
 * After a move: files that went into Documents (or under it) lose their text
 * at once; files that came out of it are queued again. `scope` is the moved
 * file, or the moved folder (everything below it). True when work was queued.
 */
export async function refreshPersonalText(tx: Tx, scope: { fileId: string } | { folderId: string }): Promise<boolean> {
  const files =
    "fileId" in scope
      ? sql`select ${scope.fileId}::uuid as id`
      : sql`with recursive tree as (
              select id from files_folders where id = ${scope.folderId}
              union all
              select f.id from files_folders f join tree t on f.parent_id = t.id
            )
            select id from files_files where folder_id in (select id from tree)`
  await tx.execute(sql`
    update files_text set status = 'skipped', reason = ${PERSONAL_REASON}, content = '', method = null, pages = null,
      started_at = null, extracted_at = null
    where file_id in (${files}) and app.files_is_personal(file_id)
      and (status <> 'skipped' or content <> '' or reason <> ${PERSONAL_REASON})`)
  const requeued = await tx.execute(sql`
    update files_text set status = 'pending', reason = '', attempts = 0, started_at = null
    where file_id in (${files}) and status = 'skipped' and reason = ${PERSONAL_REASON}
      and not app.files_is_personal(file_id)
    returning file_id`)
  return requeued.length > 0
}

export const backfillInput = z.object({
  /** Also queue the files whose reading failed. */
  retryFailed: z.boolean().default(false),
})

export const textActions = {
  fileText: defineAction({
    description:
      "Whether text was extracted from a file for search by content: status (pending, indexed, failed, skipped), how it was read (text, pdf, ocr), pages, characters and the reason when it wasn't. Null when the file has no text record yet.",
    kind: "read",
    input: idInput,
    handler: ({ id }): Promise<FileTextState | null> =>
      asViewer(async (tx) => {
        const [row] = await tx
          .select({
            status: filesText.status,
            method: filesText.method,
            reason: filesText.reason,
            pages: filesText.pages,
            chars: sql<number>`char_length(${filesText.content})`.mapWith(Number),
            startedAt: filesText.startedAt,
            extractedAt: filesText.extractedAt,
          })
          .from(filesText)
          .where(eq(filesText.fileId, id))
        if (!row) return null
        return {
          status: row.status,
          method: row.method,
          reason: row.reason,
          pages: row.pages,
          chars: row.chars,
          working: row.status === "pending" && row.startedAt !== null,
          extractedAt: row.extractedAt?.toISOString() ?? null,
        }
      }),
  }),
  rerunFileText: defineAction({
    description: "Extract a file's text again (for search by content), in the background. Personal documents stay unread.",
    kind: "write",
    input: idInput,
    handler: async ({ id }): Promise<void> => {
      const found = await asViewer(async (tx) => {
        const [file] = await tx.select({ id: filesFiles.id }).from(filesFiles).where(eq(filesFiles.id, id))
        if (!file) return false
        await tx
          .insert(filesText)
          .values({ fileId: id })
          .onConflictDoUpdate({
            target: filesText.fileId,
            set: { status: "pending", reason: "", attempts: 0, startedAt: null },
          })
        return true
      })
      if (found) queueFileText()
    },
  }),
  textOverview: defineAction({
    description: "How far text search inside files has got: files indexed, pending, failed, skipped, and files not queued yet.",
    kind: "read",
    input: emptyInput,
    handler: (): Promise<TextOverview> =>
      asViewer(async (tx) => {
        const [row] = await tx.execute<Record<"total" | "indexed" | "pending" | "failed" | "skipped" | "missing", string>>(sql`
          select count(*) as total,
            count(*) filter (where t.status = 'indexed') as indexed,
            count(*) filter (where t.status = 'pending') as pending,
            count(*) filter (where t.status = 'failed') as failed,
            count(*) filter (where t.status = 'skipped') as skipped,
            count(*) filter (where t.file_id is null) as missing
          from files_files f left join files_text t on t.file_id = f.id`)
        const n = (v: string | undefined) => Number(v ?? 0)
        return {
          total: n(row?.total),
          indexed: n(row?.indexed),
          pending: n(row?.pending),
          failed: n(row?.failed),
          skipped: n(row?.skipped),
          missing: n(row?.missing),
          running: fileTextRunning(),
        }
      }),
  }),
  indexExistingFiles: defineAction({
    description:
      "Backfill text search inside files: queue every file that has never been read (and, with retryFailed, the ones that failed). Personal documents and unreadable types are marked skipped right away. Runs in the background.",
    kind: "write",
    input: backfillInput,
    handler: async ({ retryFailed }): Promise<{ queued: number; retried: number }> => {
      const readable = sql`f.mime in (${sql.join(
        READABLE_TYPES.map((t) => sql`${t}`),
        sql`, `,
      )})`
      const result = await asViewer(async (tx) => {
        const added = await tx.execute<{ status: string }>(sql`
          insert into files_text (file_id, status, reason)
          select f.id,
            case when app.files_is_personal(f.id) or not ${readable} then 'skipped' else 'pending' end,
            case when app.files_is_personal(f.id) then ${PERSONAL_REASON}
                 when not ${readable} then ${NOT_READ_REASON} else '' end
          from files_files f
          where not exists (select 1 from files_text t where t.file_id = f.id)
          on conflict (file_id) do nothing
          returning status`)
        const retried = retryFailed
          ? await tx.execute(sql`
              update files_text set status = 'pending', reason = '', attempts = 0, started_at = null
              where status = 'failed' returning file_id`)
          : []
        return { queued: added.filter((r) => r.status === "pending").length, retried: retried.length }
      })
      if (result.queued || result.retried) queueFileText()
      return result
    },
  }),
}
