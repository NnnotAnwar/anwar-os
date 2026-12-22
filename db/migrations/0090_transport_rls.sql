-- Module: transport. Trigger, row-level security and grants for
-- transport_stops (drizzle schema in src/db/schema/transport.ts). Apply after
-- 0089_transport. Private: the owner's rows only, no public policy of any kind.

create trigger transport_stops_set_updated_at
  before update on public.transport_stops
  for each row execute function app.set_updated_at();
--> statement-breakpoint

alter table public.transport_stops enable row level security;
--> statement-breakpoint

create policy "transport: read own" on public.transport_stops for select to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "transport: insert own" on public.transport_stops for insert to os_app
  with check (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "transport: update own" on public.transport_stops for update to os_app
  using (owner_id = app.current_user_id())
  with check (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "transport: delete own" on public.transport_stops for delete to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint

grant select, insert, update, delete on public.transport_stops to os_app;
