import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import type { Cv } from "../schema"
import { defaultChoice, planImport, writesFor } from "./import-plan"
import { parseLatexResume, type ExperienceFields } from "./latex"

const parsed = parseLatexResume(readFileSync(fileURLToPath(new URL("./__fixtures__/jake-anuar.tex", import.meta.url)), "utf8"))
const empty: Cv = { profile: null, experience: [], education: [], skills: [], languages: [] }
const at = "2026-12-10T00:00:00.000Z"

describe("importing into an empty CV", () => {
  const plan = planImport(parsed, empty)

  it("creates everything and fills the profile", () => {
    expect(plan.entries.every((e) => e.status === "new")).toBe(true)
    expect(plan.entries.map((e) => e.key).slice(0, 2)).toEqual(["skills:0", "skills:1"])
    expect(plan.fields).toEqual([
      { field: "fullName", current: "", incoming: "Anuar Kairulla", status: "fill" },
      { field: "location", current: "", incoming: "Prague, Czech Republic", status: "fill" },
    ])
    expect(plan.contacts.add).toHaveLength(4)
    const writes = writesFor(plan, defaultChoice(plan))
    expect(writes.entries).toHaveLength(parsed.entries.length)
    expect(writes.profile).toEqual({ fullName: "Anuar Kairulla", location: "Prague, Czech Republic" })
    expect(writes.contacts).toHaveLength(4)
  })

  it("describes rows like the CV does", () => {
    const job = plan.entries.find((e) => e.kind === "experience")!
    expect(job).toMatchObject({ title: "Junior Web Developer", subtitle: "Cloudmaker LLP", period: "Oct 2021 – Mar 2022" })
    const school = plan.entries.find((e) => e.kind === "education")!
    expect(school).toMatchObject({ title: "B.Sc. in Economics and Management", subtitle: "University of Chemistry and Technology (VŠCHT)" })
  })
})

describe("importing again", () => {
  // The CV after a first import, with the owner's own edits on top.
  const cv: Cv = {
    profile: {
      fullName: "Anuar Kairulla",
      headline: "Economics student and web developer",
      summary: "",
      location: "Praha",
      contacts: [{ label: "Email", value: "anuarkairulla@gmail.com", url: "mailto:anuarkairulla@gmail.com" }],
      isPublic: true,
      updatedAt: at,
    },
    experience: [
      { id: "e1", role: "junior web developer", organization: "Cloudmaker LLP", location: "", startOn: null, endOn: null, description: "", isPublic: true, updatedAt: at },
    ],
    education: [],
    skills: [{ id: "s1", name: "Javascript (ES6+)", category: "Other", isPublic: true, updatedAt: at }],
    languages: parsed.entries
      .filter((e) => e.kind === "languages")
      .map((e, i) => ({ id: `l${i}`, name: e.fields.name as string, level: "", isPublic: true, updatedAt: at })),
  }
  const plan = planImport(parsed, cv)

  it("skips what the CV already has, whatever the case, accents or other fields", () => {
    const status = (kind: string, title: string) => plan.entries.find((e) => e.kind === kind && e.title === title)?.status
    expect(status("experience", "Junior Web Developer")).toBe("exists")
    expect(status("experience", "Planuj Smeny (Shift Planner)")).toBe("new")
    expect(status("skills", "JavaScript (ES6+)")).toBe("exists")
    expect(status("skills", "TypeScript")).toBe("new")
    expect(plan.entries.filter((e) => e.kind === "languages").map((e) => e.status)).toEqual(["exists", "exists", "exists", "exists"])
  })

  it("never writes an existing entry, even when asked to", () => {
    const writes = writesFor(plan, { entries: plan.entries.map((e) => e.key), profile: [], contacts: false })
    expect(writes.entries.map((e) => e.fields)).not.toContainEqual(expect.objectContaining({ role: "Junior Web Developer" }))
    expect(writes.entries.filter((e) => e.kind === "languages")).toEqual([])
  })

  it("keeps the owner's profile unless a replacement is ticked", () => {
    expect(plan.fields).toEqual([
      { field: "fullName", current: "Anuar Kairulla", incoming: "Anuar Kairulla", status: "same" },
      { field: "location", current: "Praha", incoming: "Prague, Czech Republic", status: "differs" },
    ])
    expect(writesFor(plan, defaultChoice(plan)).profile).toBeNull()
    expect(writesFor(plan, { ...defaultChoice(plan), profile: ["location"] }).profile).toEqual({ location: "Prague, Czech Republic" })
  })

  it("adds only the contacts the CV doesn't have", () => {
    expect(plan.contacts.present.map((c) => c.label)).toEqual(["Email"])
    expect(plan.contacts.add.map((c) => c.label)).toEqual(["Phone", "LinkedIn", "GitHub"])
    expect(writesFor(plan, { ...defaultChoice(plan), contacts: false }).contacts).toEqual([])
  })

  it("creates nothing the second time the same file is imported", () => {
    const after: Cv = {
      ...cv,
      experience: [...cv.experience, ...writesFor(plan, defaultChoice(plan)).entries.filter((e) => e.kind === "experience").map((e, i) => ({ ...(e.fields as ExperienceFields), startOn: null, endOn: null, id: `x${i}`, isPublic: true, updatedAt: at }))],
    }
    const again = planImport(parsed, after)
    expect(again.entries.filter((e) => e.kind === "experience").map((e) => e.status)).toEqual(["exists", "exists"])
  })
})

it("marks a line the file repeats", () => {
  const twice = parseLatexResume(String.raw`\begin{document}\section{Skills}\item Git, SQL, git\end{document}`)
  expect(planImport(twice, empty).entries.map((e) => `${e.title}:${e.status}`)).toEqual(["Git:new", "SQL:new", "git:repeat"])
})

it("only offers as many contacts as fit", () => {
  const full: Cv = {
    ...empty,
    profile: { fullName: "", headline: "", summary: "", location: "", isPublic: false, updatedAt: at, contacts: Array.from({ length: 11 }, (_, i) => ({ label: "Site", value: `s${i}.example.com` })) },
  }
  const plan = planImport(parsed, full)
  expect(plan.contacts.add).toHaveLength(1)
  expect(plan.contacts.overflow).toBe(3)
})

describe("entries the CV has under other wording", () => {
  const cv: Cv = {
    ...empty,
    education: [
      {
        id: "u1",
        institution: "University of Chemistry and Technology",
        degree: "Bachelor's Economic and Management",
        location: "Prague",
        startOn: "2023-09-01",
        endOn: "2027-02-01",
        description: "",
        isPublic: true,
        updatedAt: at,
      },
    ],
    experience: [
      { id: "x1", role: "Web developer", organization: "Cloudmaker", location: "", startOn: "2021-10-01", endOn: null, description: "", isPublic: true, updatedAt: at },
    ],
  }
  const plan = planImport(parsed, cv)
  const find = (title: string) => plan.entries.find((e) => e.title === title)!

  it("marks them similar, names the look-alike, and leaves them out by default", () => {
    expect(find("B.Sc. in Economics and Management")).toMatchObject({
      status: "similar",
      match: "Bachelor's Economic and Management · University of Chemistry and Technology",
    })
    // Same company (one name contains the other) and the same start month.
    expect(find("Junior Web Developer")).toMatchObject({ status: "similar", match: "Web developer · Cloudmaker" })
    expect(find("Associate Degree in Software Development").status).toBe("new")
    const keys = defaultChoice(plan).entries
    expect(keys).not.toContain(find("B.Sc. in Economics and Management").key)
  })

  it("imports a similar one when it is ticked", () => {
    const key = find("B.Sc. in Economics and Management").key
    const writes = writesFor(plan, { entries: [key], profile: [], contacts: false })
    expect(writes.entries).toHaveLength(1)
  })
})
