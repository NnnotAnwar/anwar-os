-- Module: trips. Triggers, row-level security and grants for trips_trips,
-- trips_items, trips_files, trips_documents, trips_packing and
-- trips_packing_templates (drizzle schema in src/db/schema/trips.ts), plus the
-- "trip" kind of osbot_deliveries. Apply after the migration that creates
-- those tables. Everything is private: the owner's rows only, no public
-- policy of any kind (no public page, sitemap, IndexNow or osbot inline mode).
--
-- Links into other modules are plain foreign keys (trips_trips.cover_file_id,
-- folder_id and calendar_event_id; trips_files.file_id;
-- trips_documents.document_id). Foreign-key checks bypass RLS, so every
-- insert / update policy also requires the row it points at to be the
-- viewer's own: without that, a guessed id could link (and later cascade
-- from) someone else's file, folder, event or document.

-- ---------------------------------------------------------------------------
-- trips_trips
-- ---------------------------------------------------------------------------
create trigger trips_trips_set_updated_at
  before update on public.trips_trips
  for each row execute function app.set_updated_at();
--> statement-breakpoint

alter table public.trips_trips enable row level security;
--> statement-breakpoint

create policy "trips: read own" on public.trips_trips for select to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "trips: insert own" on public.trips_trips for insert to os_app
  with check (
    owner_id = app.current_user_id()
    and (cover_file_id is null or exists (
      select 1 from public.files_files f where f.id = cover_file_id and f.owner_id = app.current_user_id()))
    and (folder_id is null or exists (
      select 1 from public.files_folders f where f.id = folder_id and f.owner_id = app.current_user_id()))
    and (calendar_event_id is null or exists (
      select 1 from public.calendar_events e where e.id = calendar_event_id and e.owner_id = app.current_user_id()))
  );
--> statement-breakpoint
create policy "trips: update own" on public.trips_trips for update to os_app
  using (owner_id = app.current_user_id())
  with check (
    owner_id = app.current_user_id()
    and (cover_file_id is null or exists (
      select 1 from public.files_files f where f.id = cover_file_id and f.owner_id = app.current_user_id()))
    and (folder_id is null or exists (
      select 1 from public.files_folders f where f.id = folder_id and f.owner_id = app.current_user_id()))
    and (calendar_event_id is null or exists (
      select 1 from public.calendar_events e where e.id = calendar_event_id and e.owner_id = app.current_user_id()))
  );
--> statement-breakpoint
create policy "trips: delete own" on public.trips_trips for delete to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint

grant select, insert, update, delete on public.trips_trips to os_app;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- trips_items (the plan). The (owner_id, trip_id) foreign key keeps an item
-- on the owner's own trip.
-- ---------------------------------------------------------------------------
create trigger trips_items_set_updated_at
  before update on public.trips_items
  for each row execute function app.set_updated_at();
--> statement-breakpoint

alter table public.trips_items enable row level security;
--> statement-breakpoint

create policy "trip items: read own" on public.trips_items for select to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "trip items: insert own" on public.trips_items for insert to os_app
  with check (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "trip items: update own" on public.trips_items for update to os_app
  using (owner_id = app.current_user_id())
  with check (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "trip items: delete own" on public.trips_items for delete to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint

grant select, insert, update, delete on public.trips_items to os_app;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- trips_files (insert / delete only: a ticket is attached or it isn't)
-- ---------------------------------------------------------------------------
alter table public.trips_files enable row level security;
--> statement-breakpoint

create policy "trip files: read own" on public.trips_files for select to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "trip files: insert own" on public.trips_files for insert to os_app
  with check (
    owner_id = app.current_user_id()
    and exists (select 1 from public.files_files f where f.id = file_id and f.owner_id = app.current_user_id())
  );
--> statement-breakpoint
create policy "trip files: delete own" on public.trips_files for delete to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint

grant select, insert, delete on public.trips_files to os_app;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- trips_documents (insert / delete only)
-- ---------------------------------------------------------------------------
alter table public.trips_documents enable row level security;
--> statement-breakpoint

create policy "trip documents: read own" on public.trips_documents for select to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "trip documents: insert own" on public.trips_documents for insert to os_app
  with check (
    owner_id = app.current_user_id()
    and exists (select 1 from public.documents_documents d where d.id = document_id and d.owner_id = app.current_user_id())
  );
--> statement-breakpoint
create policy "trip documents: delete own" on public.trips_documents for delete to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint

grant select, insert, delete on public.trips_documents to os_app;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- trips_packing
-- ---------------------------------------------------------------------------
create trigger trips_packing_set_updated_at
  before update on public.trips_packing
  for each row execute function app.set_updated_at();
--> statement-breakpoint

alter table public.trips_packing enable row level security;
--> statement-breakpoint

create policy "trip packing: read own" on public.trips_packing for select to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "trip packing: insert own" on public.trips_packing for insert to os_app
  with check (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "trip packing: update own" on public.trips_packing for update to os_app
  using (owner_id = app.current_user_id())
  with check (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "trip packing: delete own" on public.trips_packing for delete to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint

grant select, insert, update, delete on public.trips_packing to os_app;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- trips_packing_templates
-- ---------------------------------------------------------------------------
create trigger trips_packing_templates_set_updated_at
  before update on public.trips_packing_templates
  for each row execute function app.set_updated_at();
--> statement-breakpoint

alter table public.trips_packing_templates enable row level security;
--> statement-breakpoint

create policy "packing templates: read own" on public.trips_packing_templates for select to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "packing templates: insert own" on public.trips_packing_templates for insert to os_app
  with check (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "packing templates: update own" on public.trips_packing_templates for update to os_app
  using (owner_id = app.current_user_id())
  with check (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "packing templates: delete own" on public.trips_packing_templates for delete to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint

grant select, insert, update, delete on public.trips_packing_templates to os_app;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- osbot_deliveries: allow kind 'trip' (the evening before a trip leaves).
--
-- The drizzle schema derives this CHECK from osbotDeliveryKinds, so the
-- generated table migration already rebuilds it. This block is the merge-safe
-- fallback: it adds 'trip' to whatever kinds the constraint lists right now
-- (other branches add their own kinds the same way) and does nothing when
-- 'trip' is already there. Idempotent.
-- ---------------------------------------------------------------------------
do $$
declare
  def text;
  kinds text[];
begin
  select pg_get_constraintdef(c.oid) into def
  from pg_constraint c
  where c.conname = 'osbot_deliveries_kind_valid' and c.conrelid = 'public.osbot_deliveries'::regclass;

  if def is null then
    kinds := array['payment', 'weekly', 'budget-limit', 'monthly', 'brief', 'journal', 'document', 'closing', 'tips', 'task'];
  elsif def like '%''trip''%' then
    return;
  else
    select array_agg(m[1] order by ord) into kinds
    from regexp_matches(def, '''([^'']+)''', 'g') with ordinality as t(m, ord);
  end if;

  kinds := array_append(kinds, 'trip');
  execute 'alter table public.osbot_deliveries drop constraint if exists osbot_deliveries_kind_valid';
  execute format(
    'alter table public.osbot_deliveries add constraint osbot_deliveries_kind_valid check (kind in (%s))',
    (select string_agg(quote_literal(k), ', ') from unnest(kinds) as k)
  );
end
$$;
