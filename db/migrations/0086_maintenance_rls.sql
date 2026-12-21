-- Module: maintenance. Triggers, row-level security and grants for
-- maintenance_items and maintenance_log (drizzle schema in
-- src/db/schema/maintenance.ts). Apply after 0085_maintenance. Everything is
-- private: the owner's rows only, no public policy of any kind.

-- ---------------------------------------------------------------------------
-- maintenance_items
-- ---------------------------------------------------------------------------
create trigger maintenance_items_set_updated_at
  before update on public.maintenance_items
  for each row execute function app.set_updated_at();
--> statement-breakpoint

alter table public.maintenance_items enable row level security;
--> statement-breakpoint

create policy "maintenance: read own" on public.maintenance_items for select to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "maintenance: insert own" on public.maintenance_items for insert to os_app
  with check (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "maintenance: update own" on public.maintenance_items for update to os_app
  using (owner_id = app.current_user_id())
  with check (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "maintenance: delete own" on public.maintenance_items for delete to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint

grant select, insert, update, delete on public.maintenance_items to os_app;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- maintenance_log
--
-- The item side is a composite (owner_id, item_id) foreign key. The receipt
-- is a plain foreign key to files_files(id), so insert and update also
-- require the file to be the viewer's own: foreign-key checks bypass RLS, and
-- without this a guessed id could link someone else's file.
-- ---------------------------------------------------------------------------
alter table public.maintenance_log enable row level security;
--> statement-breakpoint

create policy "maintenance log: read own" on public.maintenance_log for select to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "maintenance log: insert own" on public.maintenance_log for insert to os_app
  with check (
    owner_id = app.current_user_id()
    and (
      file_id is null
      or exists (select 1 from public.files_files f where f.id = file_id and f.owner_id = app.current_user_id())
    )
  );
--> statement-breakpoint
create policy "maintenance log: update own" on public.maintenance_log for update to os_app
  using (owner_id = app.current_user_id())
  with check (
    owner_id = app.current_user_id()
    and (
      file_id is null
      or exists (select 1 from public.files_files f where f.id = file_id and f.owner_id = app.current_user_id())
    )
  );
--> statement-breakpoint
create policy "maintenance log: delete own" on public.maintenance_log for delete to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint

grant select, insert, update, delete on public.maintenance_log to os_app;
