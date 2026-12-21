-- Module: media (books & films). Triggers, row-level security and grants for
-- media_items (drizzle schema in src/db/schema/media.ts), and app.now_media()
-- for the public /now page. Apply after the migration that creates
-- media_items and adds now_settings.show_media.
--
-- Private by default: media_items has no public read policy, not even for the
-- site owner's rows. app.now_media() returns only the site owner's items that
-- are in progress and not hidden (show_on_now, on unless the owner turns it
-- off), while the page's "Reading & watching" section is on; and only kind,
-- title, creator and cover (never notes, rating, tags, dates or the link).

create trigger media_items_set_updated_at
  before update on public.media_items
  for each row execute function app.set_updated_at();
--> statement-breakpoint

alter table public.media_items enable row level security;
--> statement-breakpoint

create policy "media: read own" on public.media_items for select to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "media: insert own" on public.media_items for insert to os_app
  with check (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "media: update own" on public.media_items for update to os_app
  using (owner_id = app.current_user_id())
  with check (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "media: delete own" on public.media_items for delete to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint

grant select, insert, update, delete on public.media_items to os_app;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- app.now_media(): what the site owner is reading and watching, for /now
-- ---------------------------------------------------------------------------
create function app.now_media()
returns table (
  id uuid,
  kind text,
  title text,
  creator text,
  cover_url text,
  updated_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select m.id, m.kind, m.title, m.creator, m.cover_url, m.updated_at
    from public.media_items m
   where m.owner_id = app.site_owner_id()
     and m.status = 'in_progress'
     and m.show_on_now
     and coalesce((select n.show_media from public.now_settings n where n.owner_id = m.owner_id), true)
   order by array_position(array['book', 'series', 'film'], m.kind), m.started_on desc nulls last, m.updated_at desc
   limit 12
$$;
--> statement-breakpoint
revoke execute on function app.now_media() from public;
--> statement-breakpoint
grant execute on function app.now_media() to os_app;
