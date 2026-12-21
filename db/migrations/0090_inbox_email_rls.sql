-- Module: inbox. Row-level security and grants for inbox_files (drizzle
-- schema in src/db/schema/inbox.ts): Files items attached to an inbox item,
-- e.g. the PDF of an email forwarded to inbox@ (src/modules/inbox/email.ts).
-- Apply after the migration that creates the table. Private: the owner's rows
-- only.
--
-- item_id and file_id are plain foreign keys. Foreign-key checks bypass RLS,
-- so the insert policy also requires both rows to be the viewer's own:
-- without that, a guessed id could link (and later cascade from) someone
-- else's item or file. Insert / delete only: a file is attached or it isn't.

alter table public.inbox_files enable row level security;
--> statement-breakpoint

create policy "inbox files: read own" on public.inbox_files for select to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "inbox files: insert own" on public.inbox_files for insert to os_app
  with check (
    owner_id = app.current_user_id()
    and exists (select 1 from public.inbox_items i where i.id = item_id and i.owner_id = app.current_user_id())
    and exists (select 1 from public.files_files f where f.id = file_id and f.owner_id = app.current_user_id())
  );
--> statement-breakpoint
create policy "inbox files: delete own" on public.inbox_files for delete to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint

grant select, insert, delete on public.inbox_files to os_app;
