// LaTeX import into the CV (cv.previewLatexImport / cv.importLatex): `pnpm test:db`.
// Runs as a throwaway user, so the site owner's CV is never touched.
import { randomBytes } from "node:crypto"
import { readFileSync } from "node:fs"
import postgres from "postgres"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

process.env.BETTER_AUTH_URL ??= "http://127.0.0.1:3303"

const { actAs, loadViewer } = await import("@/core/auth")
const { actions } = await import("@/modules/cv/actions")

const admin = postgres(process.env.MIGRATION_DATABASE_URL!, { max: 1, onnotice: () => {} })
const source = readFileSync(new URL("../../src/modules/cv/lib/__fixtures__/jake-anuar.tex", import.meta.url), "utf8")
const user = `test-cvimport-${randomBytes(4).toString("hex")}`

async function asUser<T>(fn: () => Promise<T>) {
  const viewer = await loadViewer(user)
  return actAs(viewer!, fn)
}

beforeAll(async () => {
  await admin`
    insert into auth."user" (id, name, email, email_verified)
    values (${user}, 'Importer', ${`${user}@test.local`}, true)`
})

afterAll(async () => {
  for (const table of ["cv_experience", "cv_education", "cv_skills", "cv_languages", "cv_profile"]) {
    await admin`delete from ${admin(table)} where owner_id = ${user}`
  }
  await admin`delete from auth."user" where id = ${user}`
  await admin.end()
})

describe("importing a LaTeX résumé", () => {
  it("previews everything as new for an empty CV and writes nothing", async () => {
    const plan = await asUser(() => actions.previewLatexImport.handler({ source }))
    expect(plan.entries.every((e) => e.status === "new")).toBe(true)
    expect(plan.entries).toHaveLength(23)
    const [{ count }] = await admin<{ count: number }[]>`select count(*)::int as count from cv_skills where owner_id = ${user}`
    expect(count).toBe(0)
  })

  it("creates the picked entries in file order, fills the profile and leaves it unpublished", async () => {
    const plan = await asUser(() => actions.previewLatexImport.handler({ source }))
    const skip = plan.entries.find((e) => e.kind === "skills" && e.title === "Kanban")!.key
    const result = await asUser(() =>
      actions.importLatex.handler({
        source,
        entries: plan.entries.map((e) => e.key).filter((k) => k !== skip),
        profile: ["fullName", "location"],
        contacts: true,
      }),
    )
    expect(result).toMatchObject({ created: 22, profileFields: 2, contacts: 4 })
    const cv = result.cv
    expect(cv.profile).toMatchObject({ fullName: "Anuar Kairulla", location: "Prague, Czech Republic", isPublic: false })
    expect(cv.profile!.contacts.map((c) => c.label)).toEqual(["Phone", "Email", "LinkedIn", "GitHub"])
    expect(cv.experience.map((e) => [e.role, e.startOn, e.endOn])).toEqual([
      ["Junior Web Developer", "2021-10-01", "2022-03-01"],
      ["Planuj Smeny (Shift Planner)", "2025-01-01", null],
    ])
    expect(cv.education.map((e) => e.institution)).toEqual(["University of Chemistry and Technology (VŠCHT)", "College of Information Technology"])
    expect(cv.skills.map((s) => s.name)).not.toContain("Kanban")
    expect(cv.skills[0]).toMatchObject({ name: "JavaScript (ES6+)", category: "Languages", isPublic: true })
    expect(cv.languages.map((l) => `${l.name}: ${l.level}`)).toEqual([
      "Russian: Native",
      "Kazakh: Native/Bilingual",
      "English: Upper-Intermediate (B2)",
      "Czech: Upper-Intermediate (B2)",
    ])
  })

  it("re-importing the same file creates nothing and replaces nothing that wasn't ticked", async () => {
    await asUser(() =>
      actions.saveProfile.handler({
        fullName: "Anuar Kairulla",
        headline: "Web developer",
        summary: "",
        location: "Praha",
        contacts: [{ label: "Email", value: "anuarkairulla@gmail.com", url: "mailto:anuarkairulla@gmail.com" }],
        isPublic: true,
      }),
    )
    const plan = await asUser(() => actions.previewLatexImport.handler({ source }))
    expect(plan.entries.filter((e) => e.status === "new").map((e) => e.title)).toEqual(["Kanban"])
    expect(plan.fields.find((f) => f.field === "location")).toMatchObject({ status: "differs", current: "Praha" })

    // Ask for every key: the ones already there are still skipped.
    const result = await asUser(() =>
      actions.importLatex.handler({ source, entries: plan.entries.map((e) => e.key), profile: [], contacts: false }),
    )
    expect(result.created).toBe(1)
    expect(result.cv.skills.filter((s) => s.name === "Kanban")).toHaveLength(1)
    expect(result.cv.experience).toHaveLength(2)
    expect(result.cv.profile).toMatchObject({ location: "Praha", headline: "Web developer", isPublic: true })
    expect(result.cv.profile!.contacts).toHaveLength(1)

    const again = await asUser(() =>
      actions.importLatex.handler({ source, entries: plan.entries.map((e) => e.key), profile: ["location"], contacts: true }),
    )
    expect(again).toMatchObject({ created: 0, profileFields: 1, contacts: 3 })
    expect(again.cv.profile).toMatchObject({ location: "Prague, Czech Republic", headline: "Web developer" })
    expect(again.cv.profile!.contacts.map((c) => c.label)).toEqual(["Email", "Phone", "LinkedIn", "GitHub"])
  })
})
