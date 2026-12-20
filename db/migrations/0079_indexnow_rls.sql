-- Module: ops (IndexNow). Row-level security and grants for ops_indexnow_urls
-- and ops_indexnow_runs (src/db/schema/ops.ts). Apply after 0078_indexnow.
--
-- The sync (src/modules/ops/indexnow.ts) runs behind the signed
-- /api/internal/indexnow/sync, which acts as the site owner (actAs()), so the
-- usual "own rows" policies apply. The URL record is upserted and pruned (a
-- page that left the sitemap); runs are appended and only the newest are kept.

alter table public.ops_indexnow_urls enable row level security;
--> statement-breakpoint
alter table public.ops_indexnow_runs enable row level security;
--> statement-breakpoint

create policy "ops indexnow urls: read own" on public.ops_indexnow_urls for select to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "ops indexnow urls: insert own" on public.ops_indexnow_urls for insert to os_app
  with check (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "ops indexnow urls: update own" on public.ops_indexnow_urls for update to os_app
  using (owner_id = app.current_user_id())
  with check (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "ops indexnow urls: delete own" on public.ops_indexnow_urls for delete to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint

create policy "ops indexnow runs: read own" on public.ops_indexnow_runs for select to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "ops indexnow runs: insert own" on public.ops_indexnow_runs for insert to os_app
  with check (owner_id = app.current_user_id());
--> statement-breakpoint
-- Pruning: only the newest runs are kept.
create policy "ops indexnow runs: delete own" on public.ops_indexnow_runs for delete to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint

-- A URL's row changes only in what was sent (lastmod, when); its owner and URL never do.
grant select, insert, delete on public.ops_indexnow_urls to os_app;
--> statement-breakpoint
grant update (lastmod, submitted_at) on public.ops_indexnow_urls to os_app;
--> statement-breakpoint
-- No UPDATE: a run's record is final.
grant select, insert, delete on public.ops_indexnow_runs to os_app;
