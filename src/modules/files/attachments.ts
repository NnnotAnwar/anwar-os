import "server-only"
import { sql } from "drizzle-orm"
import type { Tx } from "@/db"

/** A place elsewhere in the app that uses a file, e.g. "Tax 2025 · Payslips". */
export type Attachment = { fileId: string; label: string }

const uuidArray = (ids: string[]) => sql`${`{${ids.join(",")}}`}::uuid[]`

/** Every file inside these folders, their subfolders included. */
export async function filesInFolders(tx: Tx, folderIds: string[]): Promise<string[]> {
  if (!folderIds.length) return []
  const rows = await tx.execute<{ id: string }>(sql`
    with recursive tree as (
      select id from files_folders where id = any(${uuidArray(folderIds)})
      union all
      select f.id from files_folders f join tree t on f.parent_id = t.id
    )
    select id from files_files where folder_id in (select id from tree)`)
  return rows.map((r) => r.id)
}

/**
 * What else in the app uses these files: tax papers, warranties, trips (files
 * and covers), documents, inbox items, maintenance entries, loan and person
 * photos, note covers. Deleting a file takes it off all of them, so the
 * delete question names them. RLS keeps it to the viewer's own rows.
 */
export async function attachmentsOf(tx: Tx, fileIds: string[]): Promise<Attachment[]> {
  if (!fileIds.length) return []
  const ids = uuidArray(fileIds)
  const rows = await tx.execute<{ file_id: string; label: string }>(sql`
    select file_id, label from (
      select l.file_id, 'Tax ' || y.year || ' · ' || i.title as label
        from tax_item_files l join tax_items i on i.id = l.item_id join tax_years y on y.id = i.year_id
        where l.file_id = any(${ids})
      union all
      select l.file_id, 'Warranty · ' || w.name
        from warranties_files l join warranties_items w on w.id = l.item_id
        where l.file_id = any(${ids})
      union all
      select l.file_id, 'Trip · ' || t.name
        from trips_files l join trips_trips t on t.id = l.trip_id
        where l.file_id = any(${ids})
      union all
      select t.cover_file_id, 'Trip cover · ' || t.name
        from trips_trips t where t.cover_file_id = any(${ids})
      union all
      select l.file_id, 'Document · ' || d.name
        from documents_files l join documents_documents d on d.id = l.document_id
        where l.file_id = any(${ids})
      union all
      select l.file_id, 'Inbox · ' || coalesce(nullif(left(btrim(i.text), 40), ''), i.url, 'item')
        from inbox_files l join inbox_items i on i.id = l.item_id
        where l.file_id = any(${ids})
      union all
      select l.file_id, 'Maintenance · ' || m.title
        from maintenance_log l join maintenance_items m on m.id = l.item_id
        where l.file_id = any(${ids})
      union all
      select l.photo_file_id, 'Loan · ' || coalesce(nullif(l.what, ''), l.name)
        from loans_loans l where l.photo_file_id = any(${ids})
      union all
      select p.photo_file_id, 'Person · ' || p.name
        from people_people p where p.photo_file_id = any(${ids})
      union all
      select n.cover_file_id, 'Note cover · ' || coalesce(nullif(n.title, ''), 'Untitled')
        from notes_notes n where n.cover_file_id = any(${ids})
    ) a
    group by file_id, label
    order by label`)
  return rows.map((r) => ({ fileId: r.file_id, label: r.label }))
}
