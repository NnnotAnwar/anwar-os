-- Module: weather. Triggers, row-level security and grants for
-- weather_settings (the owner's place for the forecast; drizzle schema in
-- src/db/schema/weather.ts). Apply after 0068_weather_settings. The web app
-- reads and writes it as the signed-in user, and osbot's morning brief reads
-- it in actAs(owner). Each user sees only their own row; no row = Prague.

create trigger weather_settings_set_updated_at
  before update on public.weather_settings
  for each row execute function app.set_updated_at();
--> statement-breakpoint

alter table public.weather_settings enable row level security;
--> statement-breakpoint

create policy "weather settings: read own" on public.weather_settings for select to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "weather settings: insert own" on public.weather_settings for insert to os_app
  with check (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "weather settings: update own" on public.weather_settings for update to os_app
  using (owner_id = app.current_user_id())
  with check (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "weather settings: delete own" on public.weather_settings for delete to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint

grant select, insert, update, delete on public.weather_settings to os_app;
