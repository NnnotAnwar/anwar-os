-- Module: notes. A note in the trash (deleted_at, 0070) is off /writing and
-- the feeds even while is_public is still set, so restoring it puts it back
-- as it was. The owner's own policies (0002, 0068) still see and change it:
-- the trash page lists it, restore and "delete forever" act on it.
drop policy "notes: read published" on public.notes_notes;
--> statement-breakpoint
create policy "notes: read published" on public.notes_notes for select to os_app
  using (is_public and deleted_at is null and owner_id = app.site_owner_id());
