-- Module: files, text search inside files. Full-text index, text search
-- configuration, row-level security, grants and the personal-documents rule
-- for files_text (drizzle schema in src/db/schema/files.ts). Apply after the
-- migration that creates files_text.
--
-- Search: app.files_text_tsv(content) with the app.files_text configuration,
-- `simple` (no stemming: files mix Czech, Russian and English) with unaccent
-- in front, so "najemni smlouva" finds "Nájemní smlouva" and "елка" finds
-- "Ёлка". unaccent is a trusted extension (Postgres 13+) shipped with the
-- official image; the migrator runs as the database owner.
--
-- Personal documents (Documents module: passport, residence permit, ID and
-- licence scans) are never indexed. A file counts as one when a document has
-- it attached (documents_files) or it lives in the top-level "Documents"
-- folder in Files (where the Documents module uploads scans; DOCUMENTS_FOLDER
-- in src/modules/documents/schema.ts) or below it. The indexer skips them,
-- attaching a file to a document wipes its text (trigger below), and search
-- leaves them out whatever files_text holds.

create extension if not exists unaccent;
--> statement-breakpoint

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_ts_config c join pg_catalog.pg_namespace n on n.oid = c.cfgnamespace
    where n.nspname = 'app' and c.cfgname = 'files_text'
  ) then
    create text search configuration app.files_text (copy = pg_catalog.simple);
    alter text search configuration app.files_text
      alter mapping for word, hword, hword_part, numword, numhword, hword_numpart
      with public.unaccent, pg_catalog.simple;
  end if;
end
$$;
--> statement-breakpoint

-- The one expression the GIN index is built on; queries must use it as is.
create or replace function app.files_text_tsv(content text) returns tsvector
language sql immutable parallel safe
as $$ select pg_catalog.to_tsvector('app.files_text'::regconfig, content) $$;
--> statement-breakpoint
grant execute on function app.files_text_tsv(text) to os_app;
--> statement-breakpoint

create index if not exists files_text_search_idx on public.files_text using gin (app.files_text_tsv(content));
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- files_text
-- ---------------------------------------------------------------------------
create trigger files_text_set_updated_at
  before update on public.files_text
  for each row execute function app.set_updated_at();
--> statement-breakpoint

alter table public.files_text enable row level security;
--> statement-breakpoint

create policy "files text: read own" on public.files_text for select to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "files text: insert own" on public.files_text for insert to os_app
  with check (
    owner_id = app.current_user_id()
    and exists (select 1 from public.files_files f where f.id = file_id and f.owner_id = app.current_user_id())
  );
--> statement-breakpoint
create policy "files text: update own" on public.files_text for update to os_app
  using (owner_id = app.current_user_id())
  with check (
    owner_id = app.current_user_id()
    and exists (select 1 from public.files_files f where f.id = file_id and f.owner_id = app.current_user_id())
  );
--> statement-breakpoint
create policy "files text: delete own" on public.files_text for delete to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint

grant select, insert, update, delete on public.files_text to os_app;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Personal documents
-- ---------------------------------------------------------------------------
-- Security invoker: runs under the caller's RLS, so it only ever looks at the
-- viewer's own attachments and folders.
create or replace function app.files_is_personal(p_file_id uuid) returns boolean
language sql stable
set search_path = ''
as $$
  select exists (select 1 from public.documents_files df where df.file_id = p_file_id)
      or exists (
        with recursive up (id, parent_id, name, depth) as (
          select fo.id, fo.parent_id, fo.name, 0
          from public.files_files f
          join public.files_folders fo on fo.id = f.folder_id
          where f.id = p_file_id
          union all
          select fo.id, fo.parent_id, fo.name, up.depth + 1
          from public.files_folders fo
          join up on fo.id = up.parent_id
          where up.depth < 64
        )
        select 1 from up where up.parent_id is null and up.name = 'Documents'
      )
$$;
--> statement-breakpoint
grant execute on function app.files_is_personal(uuid) to os_app;
--> statement-breakpoint

-- Attaching a file to a document wipes any text found in it (the indexer may
-- have read it before it was attached). Same words as PERSONAL_REASON in
-- src/modules/files/lib/text-search.ts.
create or replace function app.files_text_forget_personal() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  update public.files_text
  set status = 'skipped', method = null, content = '', pages = null, started_at = null, extracted_at = null,
      reason = 'Personal document: not indexed'
  where file_id = new.file_id and (status <> 'skipped' or content <> '');
  return null;
end
$$;
--> statement-breakpoint
revoke execute on function app.files_text_forget_personal() from public;
--> statement-breakpoint

create trigger documents_files_forget_text
  after insert on public.documents_files
  for each row execute function app.files_text_forget_personal();
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- The indexer
-- ---------------------------------------------------------------------------
-- Which users have files waiting, so the background indexer (which runs
-- outside any request, e.g. after a restart) knows whom to act as. Owner ids
-- only; the work itself runs as each owner, through RLS.
create or replace function app.files_text_pending_owners() returns setof text
language sql stable
security definer
set search_path = ''
as $$ select distinct owner_id from public.files_text where status = 'pending' $$;
--> statement-breakpoint
revoke execute on function app.files_text_pending_owners() from public;
--> statement-breakpoint
grant execute on function app.files_text_pending_owners() to os_app;
