-- Module: calendar (subscriptions). Trigger, row-level security and grants for
-- calendar_subscriptions (src/db/schema/calendar.ts, migration 0066). Private:
-- the owner's rows only. A row's url carries the feed's secret token.
-- Events copied from a feed are ordinary calendar_events rows (the existing
-- policies apply); the composite (owner_id, subscription_id) foreign key keeps
-- an event from pointing at someone else's subscription.

create trigger calendar_subscriptions_set_updated_at
  before update on public.calendar_subscriptions
  for each row execute function app.set_updated_at();
--> statement-breakpoint

alter table public.calendar_subscriptions enable row level security;
--> statement-breakpoint

create policy "calendar subscriptions: read own" on public.calendar_subscriptions for select to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "calendar subscriptions: insert own" on public.calendar_subscriptions for insert to os_app
  with check (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "calendar subscriptions: update own" on public.calendar_subscriptions for update to os_app
  using (owner_id = app.current_user_id())
  with check (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "calendar subscriptions: delete own" on public.calendar_subscriptions for delete to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint

grant select, insert, update, delete on public.calendar_subscriptions to os_app;
