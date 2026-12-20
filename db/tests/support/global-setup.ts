// `pnpm test:db` never runs in the database it's pointed at. DATABASE_URL and
// MIGRATION_DATABASE_URL name a Postgres and a database (in development the
// one `pnpm dev` uses); each run gets a fresh database of its own on that
// server, cloned from a template migrated with db/migrations, and drops it at
// the end. So no run sees what an earlier run, a crashed run or the developer
// left behind, two runs at once don't meet, and the developer's own data is
// never read or written.
//
// The template (<db>_test_template) is rebuilt only when the migrations
// change. Runs that died before cleaning up leave <db>_test_<time>_<id>
// databases; the next run drops those older than STALE_AFTER_MS.
//
// TEST_DB_IN_PLACE=1 runs in the named database itself: the restore drill
// (infra/backup/drill.sh) does, to check the restored copy, which is a
// throwaway container of its own.
import { createHash, randomBytes } from "node:crypto"
import { fileURLToPath } from "node:url"
import { drizzle } from "drizzle-orm/postgres-js"
import { readMigrationFiles } from "drizzle-orm/migrator"
import { migrate } from "drizzle-orm/postgres-js/migrator"
import postgres from "postgres"

const MIGRATIONS = fileURLToPath(new URL("../../migrations", import.meta.url))
const STALE_AFTER_MS = 6 * 60 * 60 * 1000

function required(name: string) {
  const value = process.env[name]
  if (!value) throw new Error(`test:db needs ${name} (see .env.example).`)
  return value
}

function inDatabase(url: string, database: string) {
  const u = new URL(url)
  u.pathname = `/${database}`
  return u.href
}

const quiet = { max: 1, onnotice: () => {} } as const

export default async function setup() {
  if (process.env.TEST_DB_IN_PLACE === "1") return

  const adminUrl = required("MIGRATION_DATABASE_URL")
  const appUrl = required("DATABASE_URL")
  const base = decodeURIComponent(new URL(adminUrl).pathname.slice(1))
  const appRole = decodeURIComponent(new URL(appUrl).username)
  if (!base || !appRole) throw new Error("test:db: DATABASE_URL and MIGRATION_DATABASE_URL must name a user and a database.")

  const template = `${base}_test_template`
  const runDb = `${base}_test_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`
  const migrations = readMigrationFiles({ migrationsFolder: MIGRATIONS })
  const version = createHash("sha256")
    .update(migrations.map((m) => m.hash).join("\n"))
    .digest("hex")

  // Server-level work happens from the maintenance database, never from the
  // developer's own.
  const server = postgres(inDatabase(adminUrl, "postgres"), quiet)
  const lock = `${base}_test`
  await server`select pg_advisory_lock(hashtext(${lock}))`
  try {
    // Leftovers of runs that never reached their teardown.
    const stale = await server<{ datname: string }[]>`
      select datname from pg_database where datname ~ ${`^${base}_test_[0-9a-z]+_[0-9a-f]{6}$`}`
    for (const { datname } of stale) {
      const born = parseInt(datname.slice(base.length + "_test_".length).split("_")[0]!, 36)
      if (Date.now() - born > STALE_AFTER_MS) await server`drop database if exists ${server(datname)} with (force)`
    }

    const [current] = await server<{ note: string | null }[]>`
      select shobj_description(oid, 'pg_database') as note from pg_database where datname = ${template}`
    if (current?.note !== `migrations ${version}`) {
      await server`drop database if exists ${server(template)} with (force)`
      await server`create database ${server(template)} template template0`
      const t = postgres(inDatabase(adminUrl, template), quiet)
      try {
        // As db/init/01-roles.sh does for the real database.
        await t`revoke create on schema public from public`
        await migrate(drizzle(t), { migrationsFolder: MIGRATIONS })
      } finally {
        await t.end()
      }
      // Marked done only once migrated: an interrupted build is redone.
      await server.unsafe(`comment on database "${template}" is 'migrations ${version}'`)
    }

    await server`create database ${server(runDb)} template ${server(template)}`
    await server`grant connect on database ${server(runDb)} to ${server(appRole)}`
  } finally {
    await server`select pg_advisory_unlock(hashtext(${lock}))`
  }

  // Test files read these when they load, in workers started after this.
  process.env.MIGRATION_DATABASE_URL = inDatabase(adminUrl, runDb)
  process.env.DATABASE_URL = inDatabase(appUrl, runDb)

  return async function teardown() {
    try {
      await server`drop database if exists ${server(runDb)} with (force)`
    } finally {
      await server.end()
    }
  }
}
