-- Search ignores accents and case everywhere: "najemni" finds "Nájemní
-- smlouva", "ridicsky" finds "Řidičský průkaz", "елка" finds "Ёлка".
--
-- app.search_fold(text) is the one folding every module search uses on both
-- sides of LIKE (src/db/search.ts): unaccent, then lower. The text search
-- inside files (0102) already ignores accents through its own configuration.
--
-- The trigram indexes from 0031 (and Journal's from 0056) were built on the raw columns, which a folded
-- query can't use, so they are rebuilt on app.search_fold(column). Queries of
-- three or more characters keep using them; shorter ones fall back to the
-- (owner_id, ...) indexes, as before.
--
-- Immutable although unaccent() is only stable: the dictionary is named
-- explicitly (no search_path lookup) and never changes under a running
-- database, the usual way to index unaccent. Idempotent, so it can be applied
-- again (db/tests/search.test.ts does).
create extension if not exists unaccent;
--> statement-breakpoint
create extension if not exists pg_trgm;
--> statement-breakpoint
create or replace function app.search_fold(value text) returns text
language sql immutable parallel safe
as $$ select pg_catalog.lower(public.unaccent('public.unaccent'::regdictionary, value)) $$;
--> statement-breakpoint
grant execute on function app.search_fold(text) to os_app;
--> statement-breakpoint
drop index if exists public.notes_notes_title_trgm_idx;
--> statement-breakpoint
drop index if exists public.notes_notes_body_trgm_idx;
--> statement-breakpoint
drop index if exists public.tasks_tasks_title_trgm_idx;
--> statement-breakpoint
drop index if exists public.tasks_tasks_notes_trgm_idx;
--> statement-breakpoint
drop index if exists public.inbox_items_text_trgm_idx;
--> statement-breakpoint
drop index if exists public.calendar_events_title_trgm_idx;
--> statement-breakpoint
drop index if exists public.calendar_events_notes_trgm_idx;
--> statement-breakpoint
drop index if exists public.links_links_title_trgm_idx;
--> statement-breakpoint
drop index if exists public.links_links_url_trgm_idx;
--> statement-breakpoint
drop index if exists public.links_links_note_trgm_idx;
--> statement-breakpoint
drop index if exists public.ideas_ideas_title_trgm_idx;
--> statement-breakpoint
drop index if exists public.ideas_ideas_body_trgm_idx;
--> statement-breakpoint
drop index if exists public.projects_projects_title_trgm_idx;
--> statement-breakpoint
drop index if exists public.files_files_name_trgm_idx;
--> statement-breakpoint
drop index if exists public.files_documents_title_trgm_idx;
--> statement-breakpoint
drop index if exists public.files_documents_body_trgm_idx;
--> statement-breakpoint
drop index if exists public.feedback_items_message_trgm_idx;
--> statement-breakpoint
drop index if exists public.budget_transactions_note_trgm_idx;
--> statement-breakpoint
drop index if exists public.journal_entries_text_trgm_idx;
--> statement-breakpoint
create index if not exists notes_notes_title_fold_idx on public.notes_notes using gin (app.search_fold(title) gin_trgm_ops);
--> statement-breakpoint
create index if not exists notes_notes_body_fold_idx on public.notes_notes using gin (app.search_fold(body) gin_trgm_ops);
--> statement-breakpoint
create index if not exists tasks_tasks_title_fold_idx on public.tasks_tasks using gin (app.search_fold(title) gin_trgm_ops);
--> statement-breakpoint
create index if not exists tasks_tasks_notes_fold_idx on public.tasks_tasks using gin (app.search_fold(notes) gin_trgm_ops);
--> statement-breakpoint
create index if not exists inbox_items_text_fold_idx on public.inbox_items using gin (app.search_fold(text) gin_trgm_ops);
--> statement-breakpoint
create index if not exists calendar_events_title_fold_idx on public.calendar_events using gin (app.search_fold(title) gin_trgm_ops);
--> statement-breakpoint
create index if not exists calendar_events_notes_fold_idx on public.calendar_events using gin (app.search_fold(notes) gin_trgm_ops);
--> statement-breakpoint
create index if not exists links_links_title_fold_idx on public.links_links using gin (app.search_fold(title) gin_trgm_ops);
--> statement-breakpoint
create index if not exists links_links_url_fold_idx on public.links_links using gin (app.search_fold(url) gin_trgm_ops);
--> statement-breakpoint
create index if not exists links_links_note_fold_idx on public.links_links using gin (app.search_fold(note) gin_trgm_ops);
--> statement-breakpoint
create index if not exists ideas_ideas_title_fold_idx on public.ideas_ideas using gin (app.search_fold(title) gin_trgm_ops);
--> statement-breakpoint
create index if not exists ideas_ideas_body_fold_idx on public.ideas_ideas using gin (app.search_fold(body) gin_trgm_ops);
--> statement-breakpoint
create index if not exists projects_projects_title_fold_idx on public.projects_projects using gin (app.search_fold(title) gin_trgm_ops);
--> statement-breakpoint
create index if not exists files_files_name_fold_idx on public.files_files using gin (app.search_fold(name) gin_trgm_ops);
--> statement-breakpoint
create index if not exists files_documents_title_fold_idx on public.files_documents using gin (app.search_fold(title) gin_trgm_ops);
--> statement-breakpoint
create index if not exists files_documents_body_fold_idx on public.files_documents using gin (app.search_fold(body) gin_trgm_ops);
--> statement-breakpoint
create index if not exists feedback_items_message_fold_idx on public.feedback_items using gin (app.search_fold(message) gin_trgm_ops);
--> statement-breakpoint
create index if not exists budget_transactions_note_fold_idx on public.budget_transactions using gin (app.search_fold(note) gin_trgm_ops);
--> statement-breakpoint
create index if not exists journal_entries_text_fold_idx on public.journal_entries using gin (app.search_fold(text) gin_trgm_ops);
