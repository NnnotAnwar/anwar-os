-- Module: people (a private personal CRM). Triggers, row-level security and
-- grants for people_people, people_gifts and people_interactions (drizzle
-- schema in src/db/schema/people.ts), plus the "birthday" and "people-nudge"
-- kinds of osbot_deliveries. Apply after the migration that creates those
-- tables. Everything is private: the owner's rows only, no public policy of
-- any kind (people never reach a public page, the sitemap, IndexNow or osbot's
-- inline mode).

-- ---------------------------------------------------------------------------
-- people_people
--
-- photo_file_id is a plain foreign key to files_files(id). Foreign-key checks
-- bypass RLS, so insert and update also require the photo to be the viewer's
-- own file: a guessed id must not point a person at someone else's file.
-- ---------------------------------------------------------------------------
create trigger people_people_set_updated_at
  before update on public.people_people
  for each row execute function app.set_updated_at();
--> statement-breakpoint

alter table public.people_people enable row level security;
--> statement-breakpoint

create policy "people: read own" on public.people_people for select to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "people: insert own" on public.people_people for insert to os_app
  with check (
    owner_id = app.current_user_id()
    and (
      photo_file_id is null
      or exists (select 1 from public.files_files f where f.id = photo_file_id and f.owner_id = app.current_user_id())
    )
  );
--> statement-breakpoint
create policy "people: update own" on public.people_people for update to os_app
  using (owner_id = app.current_user_id())
  with check (
    owner_id = app.current_user_id()
    and (
      photo_file_id is null
      or exists (select 1 from public.files_files f where f.id = photo_file_id and f.owner_id = app.current_user_id())
    )
  );
--> statement-breakpoint
create policy "people: delete own" on public.people_people for delete to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint

grant select, insert, update, delete on public.people_people to os_app;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- people_gifts (the person side is a composite (owner_id, person_id) key)
-- ---------------------------------------------------------------------------
create trigger people_gifts_set_updated_at
  before update on public.people_gifts
  for each row execute function app.set_updated_at();
--> statement-breakpoint

alter table public.people_gifts enable row level security;
--> statement-breakpoint

create policy "people gifts: read own" on public.people_gifts for select to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "people gifts: insert own" on public.people_gifts for insert to os_app
  with check (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "people gifts: update own" on public.people_gifts for update to os_app
  using (owner_id = app.current_user_id())
  with check (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "people gifts: delete own" on public.people_gifts for delete to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint

grant select, insert, update, delete on public.people_gifts to os_app;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- people_interactions (the timeline; "last talked" is its latest day)
-- ---------------------------------------------------------------------------
alter table public.people_interactions enable row level security;
--> statement-breakpoint

create policy "people interactions: read own" on public.people_interactions for select to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "people interactions: insert own" on public.people_interactions for insert to os_app
  with check (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "people interactions: update own" on public.people_interactions for update to os_app
  using (owner_id = app.current_user_id())
  with check (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "people interactions: delete own" on public.people_interactions for delete to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint

grant select, insert, update, delete on public.people_interactions to os_app;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- osbot_deliveries: allow kinds 'birthday' and 'people-nudge'.
--
-- The drizzle schema derives this CHECK from osbotDeliveryKinds, so the
-- generated table migration already rebuilds it. This block is the merge-safe
-- fallback: it adds the two kinds to whatever kinds the constraint lists right
-- now (other branches add their own kinds the same way) and does nothing when
-- both are already there. Idempotent.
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
  elsif def like '%''birthday''%' and def like '%''people-nudge''%' then
    return;
  else
    select array_agg(m[1] order by ord) into kinds
    from regexp_matches(def, '''([^'']+)''', 'g') with ordinality as t(m, ord);
  end if;

  if not 'birthday' = any(kinds) then kinds := array_append(kinds, 'birthday'); end if;
  if not 'people-nudge' = any(kinds) then kinds := array_append(kinds, 'people-nudge'); end if;
  execute 'alter table public.osbot_deliveries drop constraint if exists osbot_deliveries_kind_valid';
  execute format(
    'alter table public.osbot_deliveries add constraint osbot_deliveries_kind_valid check (kind in (%s))',
    (select string_agg(quote_literal(k), ', ') from unnest(kinds) as k)
  );
end
$$;
