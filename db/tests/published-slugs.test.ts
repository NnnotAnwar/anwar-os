// The proxy's publish-state read (src/core/published-slugs.ts): which
// /projects/<slug> and /writing/<slug> answer 200, everything else 404.
// It must list exactly what the public pages show, and a publish, unpublish or
// delete through the module actions must reach it. `pnpm test:db`.
import { randomBytes } from "node:crypto"
import postgres from "postgres"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

process.env.BETTER_AUTH_URL ??= "http://127.0.0.1:3303"

const { loadPublishedSlugs, isPublishedSlug } = await import("@/core/published-slugs")
const { actions: projects } = await import("@/modules/projects/actions")
const { actions: notes } = await import("@/modules/notes/actions")
const { actAs, loadViewer } = await import("@/core/auth")

const admin = postgres(process.env.MIGRATION_DATABASE_URL!, { max: 1, onnotice: () => {} })

const run = randomBytes(4).toString("hex")
const bob = `test-slugs-bob-${run}`
let owner = ""
let createdOwner = false

const asUser = async <T>(id: string, fn: () => Promise<T>) => actAs((await loadViewer(id))!, fn)
const slug = (name: string) => `${name}-${run}`
const ours = (slugs: string[]) => slugs.filter((s) => s.endsWith(`-${run}`)).sort()

beforeAll(async () => {
  const [row] = await admin<{ id: string | null }[]>`select app.site_owner_id() as id`
  if (row?.id) {
    owner = row.id
  } else {
    owner = `test-slugs-owner-${run}`
    createdOwner = true
    await admin`
      insert into auth."user" (id, name, email, email_verified, role)
      values (${owner}, 'Owner', ${`${owner}@test.local`}, true, 'owner')`
  }
  await admin`
    insert into auth."user" (id, name, email, email_verified)
    values (${bob}, 'Bob', ${`${bob}@test.local`}, true)`

  await admin`
    insert into projects_projects (owner_id, title, slug, is_public) values
      (${owner}, 'Live', ${slug("live")}, true),
      (${owner}, 'Draft', ${slug("draft")}, false),
      (${bob}, 'Bob public', ${slug("bob")}, true)`
  await admin`
    insert into notes_notes (owner_id, title, slug, is_public, published_at, deleted_at) values
      (${owner}, 'Published', ${slug("published")}, true, now(), null),
      (${owner}, 'Unpublished', ${slug("unpublished")}, false, null, null),
      (${owner}, 'Trashed', ${slug("trashed")}, true, now(), now()),
      (${bob}, 'Bob public', ${slug("bob-note")}, true, now(), null)`
})

afterAll(async () => {
  await admin`delete from projects_projects where slug like ${`%-${run}`}`
  await admin`delete from notes_notes where slug like ${`%-${run}`}`
  await admin`delete from auth."user" where id = ${bob}`
  if (createdOwner) await admin`delete from auth."user" where id = ${owner}`
  await admin.end()
})

describe("loadPublishedSlugs", () => {
  it("lists the site owner's published projects only", async () => {
    expect(ours(await loadPublishedSlugs("projects"))).toEqual([slug("live")])
  })

  it("lists the site owner's published notes, not drafts or the trash", async () => {
    expect(ours(await loadPublishedSlugs("writing"))).toEqual([slug("published")])
  })
})

describe("isPublishedSlug after writes through the module actions", () => {
  it("follows a project being unpublished, published again and deleted", async () => {
    const [{ id }] = await admin<{ id: string }[]>`select id from projects_projects where slug = ${slug("live")}`
    expect(await isPublishedSlug("projects", slug("live"))).toBe(true)

    await asUser(owner, () => projects.setPublished.handler({ id, value: false }))
    expect(await isPublishedSlug("projects", slug("live"))).toBe(false)

    await asUser(owner, () => projects.setPublished.handler({ id, value: true }))
    expect(await isPublishedSlug("projects", slug("live"))).toBe(true)

    await asUser(owner, () => projects.delete.handler({ id }))
    expect(await isPublishedSlug("projects", slug("live"))).toBe(false)
  })

  it("follows a note being trashed and restored", async () => {
    const [{ id }] = await admin<{ id: string }[]>`select id from notes_notes where slug = ${slug("published")}`
    expect(await isPublishedSlug("writing", slug("published"))).toBe(true)

    await asUser(owner, () => notes.delete.handler({ id }))
    expect(await isPublishedSlug("writing", slug("published"))).toBe(false)

    await asUser(owner, () => notes.restore.handler({ id }))
    expect(await isPublishedSlug("writing", slug("published"))).toBe(true)
  })

  it("answers 404 for drafts and someone else's published rows", async () => {
    expect(await isPublishedSlug("projects", slug("draft"))).toBe(false)
    expect(await isPublishedSlug("projects", slug("bob"))).toBe(false)
    expect(await isPublishedSlug("writing", slug("unpublished"))).toBe(false)
    expect(await isPublishedSlug("writing", slug("bob-note"))).toBe(false)
  })
})
