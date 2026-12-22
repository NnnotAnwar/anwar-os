-- Module: warranties. Triggers, row-level security and grants for
-- warranties_items, warranties_files and warranties_claims (drizzle schema in
-- src/db/schema/warranties.ts). Apply after 0089_warranties. Everything is
-- private: the owner's rows only, no public policy of any kind.
--
-- Links into other modules are plain foreign keys
-- (warranties_items.budget_transaction_id, warranties_files.file_id), and
-- foreign-key checks bypass RLS: without the checks below a guessed id could
-- link (and so reveal the existence of) someone else's transaction or file.

-- ---------------------------------------------------------------------------
-- warranties_items
-- ---------------------------------------------------------------------------
create trigger warranties_items_set_updated_at
  before update on public.warranties_items
  for each row execute function app.set_updated_at();
--> statement-breakpoint

alter table public.warranties_items enable row level security;
--> statement-breakpoint

create policy "warranties: read own" on public.warranties_items for select to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "warranties: insert own" on public.warranties_items for insert to os_app
  with check (
    owner_id = app.current_user_id()
    and (budget_transaction_id is null or exists (
      select 1 from public.budget_transactions t where t.id = budget_transaction_id and t.owner_id = app.current_user_id()))
  );
--> statement-breakpoint
create policy "warranties: update own" on public.warranties_items for update to os_app
  using (owner_id = app.current_user_id())
  with check (
    owner_id = app.current_user_id()
    and (budget_transaction_id is null or exists (
      select 1 from public.budget_transactions t where t.id = budget_transaction_id and t.owner_id = app.current_user_id()))
  );
--> statement-breakpoint
create policy "warranties: delete own" on public.warranties_items for delete to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint

grant select, insert, update, delete on public.warranties_items to os_app;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- warranties_files (the item side is a composite (owner_id, item_id) foreign
-- key; the file must be the viewer's own, on insert and on update)
-- ---------------------------------------------------------------------------
alter table public.warranties_files enable row level security;
--> statement-breakpoint

create policy "warranty files: read own" on public.warranties_files for select to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "warranty files: insert own" on public.warranties_files for insert to os_app
  with check (
    owner_id = app.current_user_id()
    and exists (select 1 from public.files_files f where f.id = file_id and f.owner_id = app.current_user_id())
  );
--> statement-breakpoint
create policy "warranty files: update own" on public.warranties_files for update to os_app
  using (owner_id = app.current_user_id())
  with check (
    owner_id = app.current_user_id()
    and exists (select 1 from public.files_files f where f.id = file_id and f.owner_id = app.current_user_id())
  );
--> statement-breakpoint
create policy "warranty files: delete own" on public.warranties_files for delete to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint

grant select, insert, update, delete on public.warranties_files to os_app;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- warranties_claims
-- ---------------------------------------------------------------------------
create trigger warranties_claims_set_updated_at
  before update on public.warranties_claims
  for each row execute function app.set_updated_at();
--> statement-breakpoint

alter table public.warranties_claims enable row level security;
--> statement-breakpoint

create policy "warranty claims: read own" on public.warranties_claims for select to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "warranty claims: insert own" on public.warranties_claims for insert to os_app
  with check (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "warranty claims: update own" on public.warranties_claims for update to os_app
  using (owner_id = app.current_user_id())
  with check (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "warranty claims: delete own" on public.warranties_claims for delete to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint

grant select, insert, update, delete on public.warranties_claims to os_app;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- osbot_deliveries: allow kind 'warranty' (a warranty about to end).
--
-- The drizzle schema derives this CHECK from osbotDeliveryKinds, so the
-- generated table migration already rebuilds it. This block is the merge-safe
-- fallback: it adds 'warranty' to whatever kinds the constraint lists right
-- now (other branches add their own kinds the same way) and does nothing when
-- 'warranty' is already there. Idempotent.
-- ---------------------------------------------------------------------------
do $$
declare
  def text;
  kinds text[];
begin
  select pg_get_constraintdef(c.oid) into def
  from pg_constraint c
  where c.conname = 'osbot_deliveries_kind_valid' and c.conrelid = 'public.osbot_deliveries'::regclass;

  if def is null then
    kinds := array['payment', 'weekly', 'budget-limit', 'monthly', 'brief', 'journal', 'document', 'closing', 'tips', 'task'];
  elsif def like '%''warranty''%' then
    return;
  else
    select array_agg(m[1] order by ord) into kinds
    from regexp_matches(def, '''([^'']+)''', 'g') with ordinality as t(m, ord);
  end if;

  kinds := array_append(kinds, 'warranty');
  execute 'alter table public.osbot_deliveries drop constraint if exists osbot_deliveries_kind_valid';
  execute format(
    'alter table public.osbot_deliveries add constraint osbot_deliveries_kind_valid check (kind in (%s))',
    (select string_agg(quote_literal(k), ', ') from unnest(kinds) as k)
  );
end
$$;
