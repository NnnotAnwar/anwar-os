-- Module: parcels. Triggers, row-level security and grants for
-- parcels_parcels and parcels_events (drizzle schema in
-- src/db/schema/parcels.ts), plus the "parcel" kind of osbot_deliveries.
-- Apply after the migration that creates those tables. Everything is
-- private: the owner's rows only, no public policy of any kind (no public
-- page, sitemap, IndexNow or osbot inline mode).

-- ---------------------------------------------------------------------------
-- parcels_parcels
-- ---------------------------------------------------------------------------
create trigger parcels_parcels_set_updated_at
  before update on public.parcels_parcels
  for each row execute function app.set_updated_at();
--> statement-breakpoint

alter table public.parcels_parcels enable row level security;
--> statement-breakpoint

create policy "parcels: read own" on public.parcels_parcels for select to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "parcels: insert own" on public.parcels_parcels for insert to os_app
  with check (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "parcels: update own" on public.parcels_parcels for update to os_app
  using (owner_id = app.current_user_id())
  with check (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "parcels: delete own" on public.parcels_parcels for delete to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint

grant select, insert, update, delete on public.parcels_parcels to os_app;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- parcels_events. The composite (owner_id, parcel_id) foreign key keeps an
-- event on the owner's own parcel.
-- ---------------------------------------------------------------------------
alter table public.parcels_events enable row level security;
--> statement-breakpoint

create policy "parcel events: read own" on public.parcels_events for select to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "parcel events: insert own" on public.parcels_events for insert to os_app
  with check (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "parcel events: update own" on public.parcels_events for update to os_app
  using (owner_id = app.current_user_id())
  with check (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "parcel events: delete own" on public.parcels_events for delete to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint

grant select, insert, update, delete on public.parcels_events to os_app;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- osbot_deliveries: allow kind 'parcel' (a parcel's status changed; key
-- `<parcel id>:<status>`).
--
-- The drizzle schema derives this CHECK from osbotDeliveryKinds, so the
-- generated table migration already rebuilds it. This block is the merge-safe
-- fallback: it adds 'parcel' to whatever kinds the constraint lists right now
-- (other branches add their own kinds the same way) and does nothing when
-- 'parcel' is already there. Idempotent.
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
  elsif def like '%''parcel''%' then
    return;
  else
    select array_agg(m[1] order by ord) into kinds
    from regexp_matches(def, '''([^'']+)''', 'g') with ordinality as t(m, ord);
  end if;

  kinds := array_append(kinds, 'parcel');
  execute 'alter table public.osbot_deliveries drop constraint if exists osbot_deliveries_kind_valid';
  execute format(
    'alter table public.osbot_deliveries add constraint osbot_deliveries_kind_valid check (kind in (%s))',
    (select string_agg(quote_literal(k), ', ') from unnest(kinds) as k)
  );
end
$$;
