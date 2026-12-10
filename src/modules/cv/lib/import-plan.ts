// What importing a parsed résumé would change in the CV, and what the owner
// picked of it. Pure, so the preview and the import agree: the server builds
// the plan again from the same file inside the import's transaction.

import type { CvContact } from "@/db/schema/cv"
import { formatPeriod, type Cv, type EntryKind } from "../schema"
import type { ParsedEntry, ParsedResume } from "./latex"

export const profileFields = ["fullName", "headline", "location", "summary"] as const
export type ProfileField = (typeof profileFields)[number]

export type PlanField = {
  field: ProfileField
  current: string
  incoming: string
  /** fill: the CV has nothing there yet; differs: importing would replace what's there. */
  status: "fill" | "same" | "differs"
}

export type PlanEntry = {
  /** "experience:0": the kind and its position among that kind in the file. Stable for the same file. */
  key: string
  kind: EntryKind
  fields: ParsedEntry["fields"]
  title: string
  subtitle: string
  period: string
  section: string
  notes: string[]
  /**
   * new: will be created. exists: the CV already has it (never written).
   * similar: looks like `match` in the CV (same place, different wording): left out unless ticked.
   * repeat: an earlier line of the file has it.
   */
  status: "new" | "exists" | "similar" | "repeat"
  /** The CV entry it matches or resembles, as "title · subtitle". */
  match?: string
}

export type ImportPlan = {
  fields: PlanField[]
  contacts: { add: CvContact[]; present: CvContact[]; overflow: number }
  entries: PlanEntry[]
  warnings: string[]
}

export type ImportChoice = {
  /** Keys of the new entries to create. */
  entries: string[]
  /** Profile fields to take from the file (filling or replacing). */
  profile: ProfileField[]
  /** Add the file's contacts the CV doesn't have yet. */
  contacts: boolean
}

/** Lowercase, no accents, no punctuation: "VŠCHT, Prague" and "vscht prague" match. */
export function norm(s: string) {
  return s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
}

/** What makes two entries "the same" for import: the job at the place, the school and degree, the skill, the language. */
export function matchKey(kind: EntryKind, f: Record<string, unknown>): string {
  const s = (k: string) => norm(String(f[k] ?? ""))
  switch (kind) {
    case "experience":
      return `${s("role")}|${s("organization")}`
    case "education":
      return `${s("institution")}|${s("degree")}`
    case "skills":
    case "languages":
      return s("name")
  }
}

/** One contains the other, as words: "University of Chemistry and Technology" ~ "… (VŠCHT)". */
function overlaps(a: string, b: string) {
  const x = norm(a)
  const y = norm(b)
  if (!x || !y) return false
  return ` ${x} `.includes(` ${y} `) || ` ${y} `.includes(` ${x} `)
}

const sameMonth = (a: string | null | undefined, b: string | null | undefined) => Boolean(a && b && a.slice(0, 7) === b.slice(0, 7))

type Existing = { experience: Cv["experience"]; education: Cv["education"] }

/** An entry in the CV that is probably this one under other wording, or null. */
export function resemble(e: ParsedEntry, cv: Existing): { title: string; subtitle: string } | null {
  if (e.kind === "experience") {
    const f = e.fields
    const hit = cv.experience.find(
      (x) =>
        (overlaps(x.organization, f.organization) && (overlaps(x.role, f.role) || sameMonth(x.startOn, f.startOn))) ||
        (overlaps(x.role, f.role) && sameMonth(x.startOn, f.startOn)),
    )
    return hit ? { title: hit.role, subtitle: hit.organization } : null
  }
  if (e.kind === "education") {
    const f = e.fields
    const hit = cv.education.find(
      (x) =>
        overlaps(x.institution, f.institution) &&
        (!x.degree || !f.degree || overlaps(x.degree, f.degree) || sameMonth(x.startOn, f.startOn) || sameMonth(x.endOn, f.endOn)),
    )
    return hit ? { title: hit.degree || hit.institution, subtitle: hit.degree ? hit.institution : "" } : null
  }
  return null
}

const contactKey = (c: CvContact) => norm(c.url || c.value)

function describe(e: ParsedEntry): { title: string; subtitle: string; period: string } {
  const month = (v: string) => (v ? `${v}-01` : null)
  switch (e.kind) {
    case "experience":
      return { title: e.fields.role, subtitle: e.fields.organization, period: formatPeriod(month(e.fields.startOn), month(e.fields.endOn)) }
    case "education":
      return { title: e.fields.degree || e.fields.institution, subtitle: e.fields.degree ? e.fields.institution : "", period: formatPeriod(month(e.fields.startOn), month(e.fields.endOn)) }
    case "skills":
      return { title: e.fields.name, subtitle: e.fields.category, period: "" }
    case "languages":
      return { title: e.fields.name, subtitle: e.fields.level, period: "" }
  }
}

export function planImport(parsed: ParsedResume, cv: Cv): ImportPlan {
  const current = cv.profile
  const fields: PlanField[] = profileFields
    .filter((field) => parsed.profile[field].trim())
    .map((field) => {
      const have = (current?.[field] ?? "").trim()
      const incoming = parsed.profile[field].trim()
      return { field, current: have, incoming, status: !have ? "fill" : norm(have) === norm(incoming) ? "same" : "differs" }
    })

  const existingContacts = new Set((current?.contacts ?? []).map(contactKey))
  const add: CvContact[] = []
  const present: CvContact[] = []
  for (const c of parsed.profile.contacts) {
    const key = contactKey(c)
    if (existingContacts.has(key)) present.push(c)
    else {
      existingContacts.add(key)
      add.push(c)
    }
  }
  const room = Math.max(0, 12 - (current?.contacts.length ?? 0))

  const have: Record<EntryKind, Set<string>> = {
    experience: new Set(cv.experience.map((e) => matchKey("experience", e))),
    education: new Set(cv.education.map((e) => matchKey("education", e))),
    skills: new Set(cv.skills.map((e) => matchKey("skills", e))),
    languages: new Set(cv.languages.map((e) => matchKey("languages", e))),
  }
  const seen: Record<EntryKind, Set<string>> = { experience: new Set(), education: new Set(), skills: new Set(), languages: new Set() }
  const counters: Record<EntryKind, number> = { experience: 0, education: 0, skills: 0, languages: 0 }

  const label = (t: { title: string; subtitle: string }) => [t.title, t.subtitle].filter(Boolean).join(" · ")
  const exact = (e: ParsedEntry, key: string) => {
    const list = cv[e.kind] as unknown as Record<string, unknown>[]
    const hit = list.find((x) => matchKey(e.kind, x) === key)
    if (!hit) return undefined
    if (e.kind === "experience") return label({ title: String(hit.role), subtitle: String(hit.organization) })
    if (e.kind === "education") return label({ title: String(hit.degree || hit.institution), subtitle: hit.degree ? String(hit.institution) : "" })
    return label({ title: String(hit.name), subtitle: String(hit.category ?? hit.level ?? "") })
  }

  const entries = parsed.entries.map((e): PlanEntry => {
    const key = `${e.kind}:${counters[e.kind]++}`
    const id = matchKey(e.kind, e.fields)
    const base = { key, kind: e.kind, fields: e.fields, section: e.section, notes: e.notes, ...describe(e) }
    const repeat = seen[e.kind].has(id)
    seen[e.kind].add(id)
    if (have[e.kind].has(id)) return { ...base, status: "exists", match: exact(e, id) }
    if (repeat) return { ...base, status: "repeat" }
    const like = resemble(e, cv)
    if (like) return { ...base, status: "similar", match: label(like) }
    return { ...base, status: "new" }
  })

  return {
    fields,
    contacts: { add: add.slice(0, room), present, overflow: Math.max(0, add.length - room) },
    entries,
    warnings: parsed.warnings,
  }
}

/** The default choice: every new entry (not the similar ones), every empty field filled, nothing replaced, new contacts added. */
export function defaultChoice(plan: ImportPlan): ImportChoice {
  return {
    entries: plan.entries.filter((e) => e.status === "new").map((e) => e.key),
    profile: plan.fields.filter((f) => f.status === "fill").map((f) => f.field),
    contacts: plan.contacts.add.length > 0,
  }
}

export type ImportWrites = {
  entries: { kind: EntryKind; fields: ParsedEntry["fields"] }[]
  /** Fields to set on the profile; null when the profile isn't touched. */
  profile: Partial<Record<ProfileField, string>> | null
  /** Contacts to append. */
  contacts: CvContact[]
}

/** Turns a plan and the owner's choice into writes. Entries already in the CV (or repeated in the file) are never written, whatever the choice says. */
export function writesFor(plan: ImportPlan, choice: ImportChoice): ImportWrites {
  const picked = new Set(choice.entries)
  const entries = plan.entries.filter((e) => (e.status === "new" || e.status === "similar") && picked.has(e.key)).map((e) => ({ kind: e.kind, fields: e.fields }))
  const profile: Partial<Record<ProfileField, string>> = {}
  for (const f of plan.fields) {
    if (f.status !== "same" && choice.profile.includes(f.field)) profile[f.field] = f.incoming
  }
  const contacts = choice.contacts ? plan.contacts.add : []
  return { entries, profile: Object.keys(profile).length ? profile : null, contacts }
}
