-- Module: weather. Triggers, row-level security and grants for
-- weather_alert_settings (osbot's rain and air alerts: on/off, alert windows,
-- before events, the muted day; drizzle schema in src/db/schema/weather.ts).
-- Apply after 0105_weather_alerts. The web app reads and writes it as the
-- signed-in user, and osbot's alert poll (and its 🔕 Mute today) in
-- actAs(owner). Each user sees only their own row; no row = the defaults.

create trigger weather_alert_settings_set_updated_at
  before update on public.weather_alert_settings
  for each row execute function app.set_updated_at();
--> statement-breakpoint

alter table public.weather_alert_settings enable row level security;
--> statement-breakpoint

create policy "weather alert settings: read own" on public.weather_alert_settings for select to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "weather alert settings: insert own" on public.weather_alert_settings for insert to os_app
  with check (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "weather alert settings: update own" on public.weather_alert_settings for update to os_app
  using (owner_id = app.current_user_id())
  with check (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "weather alert settings: delete own" on public.weather_alert_settings for delete to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint

grant select, insert, update, delete on public.weather_alert_settings to os_app;
