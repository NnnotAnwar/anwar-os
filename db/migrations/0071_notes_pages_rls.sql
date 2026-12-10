-- Module: notes. Policies for the page features of 0070 (icon, cover,
-- pages inside pages, trash).
--
-- Cover: cover_file_id is a plain foreign key to files_files(id). Foreign-key
-- checks bypass RLS, so without this a guessed id could point a note at
-- someone else's file. Insert and update now also require the cover to be the
-- viewer's own file (same rule as documents_files, 0058). Deleting the file
-- clears the cover (on delete set null).
--
-- Pages inside pages need no policy: the parent link is (owner_id, parent_id)
-- → (owner_id, id), so it can only reach the owner's own notes.
--
-- Trash: a note in the trash (deleted_at) is off /writing and the feeds even
-- while is_public is still set, so restoring it puts it back as it was. The
-- owner's own policies still see and change it: the trash page lists it,
-- restore and "delete forever" act on it.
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
--> statement-breakpoint
drop policy "notes: read published" on public.notes_notes;
--> statement-breakpoint
create policy "notes: read published" on public.notes_notes for select to os_app
  using (is_public and deleted_at is null and owner_id = app.site_owner_id());
