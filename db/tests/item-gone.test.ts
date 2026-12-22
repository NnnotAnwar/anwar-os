// Autosave into a deleted item: `pnpm test:db`. Each editor's update throws its
// "gone" error for an item that was deleted (here, elsewhere or by a bot), so the
// save action answers GONE and the editor stops saving (src/lib/item-gone.ts)
// instead of saying "Check your connection" on every keystroke.
import { randomBytes } from "node:crypto"
import postgres from "postgres"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

// Outside Next there is no cache to revalidate.
vi.mock("next/cache", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/cache")>()),
  revalidatePath: vi.fn(),
}))

process.env.BETTER_AUTH_URL ??= "http://127.0.0.1:3303"

const { actAs, loadViewer } = await import("@/core/auth")
const { ItemGoneError } = await import("@/lib/item-gone")
const goals = await import("@/modules/goals/actions")
const media = await import("@/modules/media/actions")
const projects = await import("@/modules/projects/actions")
const ideas = await import("@/modules/ideas/actions")
const cv = await import("@/modules/cv/actions")
const feedback = await import("@/modules/feedback/server-actions")
const contact = await import("@/modules/feedback/contact/server-actions")
const { createIdeaInput } = await import("@/modules/ideas/schema")
const { createMediaInput } = await import("@/modules/media/schema")
const { projectInput } = await import("@/modules/projects/schema")

const admin = postgres(process.env.MIGRATION_DATABASE_URL!, { max: 1, onnotice: () => {} })
const run = randomBytes(4).toString("hex")
let owner = ""
let createdOwner = false

async function asOwner<T>(fn: () => Promise<T>) {
  const viewer = await loadViewer(owner)
  return actAs(viewer!, fn)
}

beforeAll(async () => {
  const [row] = await admin<{ id: string | null }[]>`select app.site_owner_id() as id`
  if (row?.id) {
    owner = row.id
  } else {
    owner = `test-owner-${run}`
    createdOwner = true
    await admin`
      insert into auth."user" (id, name, email, email_verified, role)
      values (${owner}, 'Owner', ${`${owner}@test.local`}, true, 'owner')`
  }
})

afterAll(async () => {
  if (createdOwner) await admin`delete from auth."user" where id = ${owner}`
  await admin.end()
})

describe("saving an item that was deleted", () => {
  it("goals: GoalGoneError, still a GoalInputError for the bot's 404", async () => {
    const error = await asOwner(async () => {
      const { id } = await goals.actions.create.handler({ title: `Gone ${run}`, year: 2031, why: "", targetValue: null, targetUnit: "", currentValue: 0 })
      await goals.actions.delete.handler({ id })
      return goals.actions.update.handler({ id, title: `Gone ${run}`, why: "", year: 2031, targetValue: null, targetUnit: "" }).catch((e) => e)
    })
    expect(error).toBeInstanceOf(goals.GoalGoneError)
    expect(error).toBeInstanceOf(goals.GoalInputError)
  })

  it("media: MediaGoneError, still a MediaInputError for the bot's 404", async () => {
    const error = await asOwner(async () => {
      const input = createMediaInput.parse({ kind: "book", title: `Gone ${run}` })
      const { id } = await media.actions.create.handler(input)
      await media.actions.delete.handler({ id })
      return media.actions.update.handler({ id, ...input }).catch((e) => e)
    })
    expect(error).toBeInstanceOf(media.MediaGoneError)
    expect(error).toBeInstanceOf(media.MediaInputError)
  })

  it("projects, ideas and CV entries: ItemGoneError", async () => {
    const errors = await asOwner(async () => {
      const fields = projectInput.parse({
        title: `Gone ${run}`,
        slug: `gone-${run}`,
        summary: "",
        body: "",
        status: "building",
        role: "",
        stack: [],
        liveUrl: "",
        repoUrl: "",
        demoUrl: "",
        coverUrl: "",
        featured: false,
        isPublic: false,
      })
      const project = await projects.actions.create.handler(fields)
      await projects.actions.delete.handler({ id: project.id })

      const ideaFields = createIdeaInput.parse({ title: `Gone ${run}` })
      const idea = await ideas.actions.create.handler(ideaFields)
      await ideas.actions.delete.handler({ id: idea.id })

      const skill = { name: `Gone ${run}`, category: "", isPublic: true }
      const entry = await cv.actions.saveEntry.handler({ kind: "skills", id: null, fields: skill })
      await cv.actions.deleteEntry.handler({ kind: "skills", id: entry.id })

      return Promise.all([
        projects.actions.update.handler({ id: project.id, ...fields }).catch((e) => e),
        ideas.actions.update.handler({ id: idea.id, ...ideaFields }).catch((e) => e),
        cv.actions.saveEntry.handler({ kind: "skills", id: entry.id, fields: skill }).catch((e) => e),
      ])
    })
    for (const error of errors) expect(error).toBeInstanceOf(ItemGoneError)
  })

  it("feedback and contact: a status change on a deleted item fails, so no success toast with Undo", async () => {
    const id = "00000000-0000-4000-8000-000000000000"
    const results = await asOwner(() =>
      Promise.all([feedback.setFeedbackStatus({ id, status: "done" }), contact.setContactStatus({ id, status: "archived" })]),
    )
    expect(results).toEqual([
      { ok: false, error: "This feedback no longer exists." },
      { ok: false, error: "This message no longer exists." },
    ])
  })
})
