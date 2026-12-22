-- Module: prices (the price watch). Triggers, row-level security and grants
-- for prices_watches and prices_points (drizzle schema in
-- src/db/schema/prices.ts). Apply after 0089_prices. Everything is private:
-- the owner's rows only, no public policy of any kind.

-- ---------------------------------------------------------------------------
-- prices_watches
--
-- gift_id is a plain foreign key to people_gifts(id), so insert and update
-- also require the gift idea to be the viewer's own: foreign-key checks
-- bypass RLS, and without this a guessed id could tie a watch to someone
-- else's gift idea.
-- ---------------------------------------------------------------------------
create trigger prices_watches_set_updated_at
  before update on public.prices_watches
  for each row execute function app.set_updated_at();
--> statement-breakpoint

alter table public.prices_watches enable row level security;
--> statement-breakpoint

create policy "prices: read own" on public.prices_watches for select to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "prices: insert own" on public.prices_watches for insert to os_app
  with check (
    owner_id = app.current_user_id()
    and (
      gift_id is null
      or exists (select 1 from public.people_gifts g where g.id = gift_id and g.owner_id = app.current_user_id())
    )
  );
--> statement-breakpoint
create policy "prices: update own" on public.prices_watches for update to os_app
  using (owner_id = app.current_user_id())
  with check (
    owner_id = app.current_user_id()
    and (
      gift_id is null
      or exists (select 1 from public.people_gifts g where g.id = gift_id and g.owner_id = app.current_user_id())
    )
  );
--> statement-breakpoint
create policy "prices: delete own" on public.prices_watches for delete to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint

grant select, insert, update, delete on public.prices_watches to os_app;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- prices_points (the history). The watch side is a composite
-- (owner_id, watch_id) foreign key.
-- ---------------------------------------------------------------------------
alter table public.prices_points enable row level security;
--> statement-breakpoint

create policy "prices points: read own" on public.prices_points for select to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "prices points: insert own" on public.prices_points for insert to os_app
  with check (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "prices points: update own" on public.prices_points for update to os_app
  using (owner_id = app.current_user_id())
  with check (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "prices points: delete own" on public.prices_points for delete to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint

grant select, insert, update, delete on public.prices_points to os_app;
