-- Module: notes. A note's cover picture (cover_file_id, 0067) is a plain
-- foreign key to files_files(id). Foreign-key checks bypass RLS, so without
-- this a guessed id could point a note at someone else's file. Insert and
-- update now also require the cover to be the viewer's own file (same rule as
-- documents_files, 0058). Deleting the file clears the cover (on delete set null).
drop policy "notes: insert own" on public.notes_notes;
--> statement-breakpoint
create policy "notes: insert own" on public.notes_notes for insert to os_app
  with check (
    owner_id = app.current_user_id()
    and (
      cover_file_id is null
      or exists (
        select 1 from public.files_files f
        where f.id = cover_file_id and f.owner_id = app.current_user_id()
      )
    )
  );
--> statement-breakpoint
drop policy "notes: update own" on public.notes_notes;
--> statement-breakpoint
create policy "notes: update own" on public.notes_notes for update to os_app
  using (owner_id = app.current_user_id())
  with check (
    owner_id = app.current_user_id()
    and (
      cover_file_id is null
      or exists (
        select 1 from public.files_files f
        where f.id = cover_file_id and f.owner_id = app.current_user_id()
      )
    )
  );
