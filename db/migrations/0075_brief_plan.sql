CREATE TABLE "osbot_brief_plans" (
	"owner_id" text DEFAULT app.current_user_id() NOT NULL,
	"day" date NOT NULL,
	"plan" text,
	"attempts" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "osbot_brief_plans_pkey" PRIMARY KEY("owner_id","day"),
	CONSTRAINT "osbot_brief_plans_plan_length" CHECK ("osbot_brief_plans"."plan" is null or char_length("osbot_brief_plans"."plan") between 1 and 1000),
	CONSTRAINT "osbot_brief_plans_attempts_range" CHECK ("osbot_brief_plans"."attempts" between 1 and 10)
);
--> statement-breakpoint
ALTER TABLE "osbot_settings" ADD COLUMN "brief_plan" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "osbot_brief_plans" ADD CONSTRAINT "osbot_brief_plans_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint

-- osbot_brief_plans: the morning brief's AI "Plan for today", one row per
-- owner and local day (drizzle schema in src/db/schema/osbot.ts). The web app
-- writes it as the owner inside osbot's API (actAs) and prunes rows older
-- than 30 days. Each user sees only their own rows.

create trigger osbot_brief_plans_set_updated_at
  before update on public.osbot_brief_plans
  for each row execute function app.set_updated_at();
--> statement-breakpoint

alter table public.osbot_brief_plans enable row level security;
--> statement-breakpoint

create policy "osbot brief plans: read own" on public.osbot_brief_plans for select to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "osbot brief plans: insert own" on public.osbot_brief_plans for insert to os_app
  with check (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "osbot brief plans: update own" on public.osbot_brief_plans for update to os_app
  using (owner_id = app.current_user_id())
  with check (owner_id = app.current_user_id());
--> statement-breakpoint
create policy "osbot brief plans: delete own" on public.osbot_brief_plans for delete to os_app
  using (owner_id = app.current_user_id());
--> statement-breakpoint

grant select, insert, update, delete on public.osbot_brief_plans to os_app;
