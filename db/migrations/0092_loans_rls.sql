-- Module: loans ("Lent & borrowed"). Triggers, row-level security and grants
-- for loans_loans (drizzle schema in src/db/schema/loans.ts), plus the "loan"
-- kind of osbot_deliveries. Apply after the migration that creates the table.
-- Everything is private: the owner's rows only, no public policy of any kind
-- (loans never reach a public page, the sitemap, IndexNow or osbot's inline mode).
--
-- person_id and photo_file_id are plain foreign keys (to people_people(id)
-- and files_files(id)). Foreign-key checks bypass RLS, so insert and update
-- also require the person and the photo to be the viewer's own: a guessed id
-- must not link someone else's person or file.

create trigger loans_loans_set_updated_at
  before update on public.loans_loans
  for each row execute function app.set_updated_at();
--> statement-breakpoint

alter table public.loans_loans enable row level security;
--> statement-breakpoint

create policy "loans: read own" on public.loans_loans for select to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "loans: insert own" on public.loans_loans for insert to os_app
  with check (
    owner_id = app.current_user_id()
    and (
      person_id is null
      or exists (select 1 from public.people_people p where p.id = person_id and p.owner_id = app.current_user_id())
    )
    and (
      photo_file_id is null
      or exists (select 1 from public.files_files f where f.id = photo_file_id and f.owner_id = app.current_user_id())
    )
  );
--> statement-breakpoint
create policy "loans: update own" on public.loans_loans for update to os_app
  using (owner_id = app.current_user_id())
  with check (
    owner_id = app.current_user_id()
    and (
      person_id is null
      or exists (select 1 from public.people_people p where p.id = person_id and p.owner_id = app.current_user_id())
    )
    and (
      photo_file_id is null
      or exists (select 1 from public.files_files f where f.id = photo_file_id and f.owner_id = app.current_user_id())
    )
  );
--> statement-breakpoint
create policy "loans: delete own" on public.loans_loans for delete to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint

grant select, insert, update, delete on public.loans_loans to os_app;
