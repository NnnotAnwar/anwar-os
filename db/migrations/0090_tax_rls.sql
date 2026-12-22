-- Module: tax. Triggers, row-level security and grants for tax_years,
-- tax_items and tax_item_files (drizzle schema in src/db/schema/tax.ts).
-- Apply after the migration that creates those tables. Everything is
-- private: the owner's rows only, no public policy of any kind (no public
-- page, sitemap, IndexNow or osbot inline mode).
--
-- The year and item sides are composite (owner_id, …) foreign keys, so an
-- item can only sit on the owner's own year and a file link on the owner's
-- own item. The file side is a plain foreign key to files_files(id):
-- foreign-key checks bypass RLS, so the insert policy also requires the file
-- to be the viewer's own. Without that, a guessed id could link (and later
-- cascade from) someone else's file.

-- ---------------------------------------------------------------------------
-- tax_years
-- ---------------------------------------------------------------------------
create trigger tax_years_set_updated_at
  before update on public.tax_years
  for each row execute function app.set_updated_at();
--> statement-breakpoint

alter table public.tax_years enable row level security;
--> statement-breakpoint

create policy "tax years: read own" on public.tax_years for select to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "tax years: insert own" on public.tax_years for insert to os_app
  with check (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "tax years: update own" on public.tax_years for update to os_app
  using (owner_id = app.current_user_id())
  with check (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "tax years: delete own" on public.tax_years for delete to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint

grant select, insert, update, delete on public.tax_years to os_app;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- tax_items
-- ---------------------------------------------------------------------------
create trigger tax_items_set_updated_at
  before update on public.tax_items
  for each row execute function app.set_updated_at();
--> statement-breakpoint

alter table public.tax_items enable row level security;
--> statement-breakpoint

create policy "tax items: read own" on public.tax_items for select to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "tax items: insert own" on public.tax_items for insert to os_app
  with check (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "tax items: update own" on public.tax_items for update to os_app
  using (owner_id = app.current_user_id())
  with check (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "tax items: delete own" on public.tax_items for delete to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint

grant select, insert, update, delete on public.tax_items to os_app;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- tax_item_files (insert / delete only: a file is attached or it isn't)
-- ---------------------------------------------------------------------------
alter table public.tax_item_files enable row level security;
--> statement-breakpoint

create policy "tax item files: read own" on public.tax_item_files for select to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "tax item files: insert own" on public.tax_item_files for insert to os_app
  with check (
    owner_id = app.current_user_id()
    and exists (select 1 from public.files_files f where f.id = file_id and f.owner_id = app.current_user_id())
  );
--> statement-breakpoint
create policy "tax item files: delete own" on public.tax_item_files for delete to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint

grant select, insert, delete on public.tax_item_files to os_app;
