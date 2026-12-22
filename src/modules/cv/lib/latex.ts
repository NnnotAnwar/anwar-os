// LaTeX résumé → the CV module's own data. Pure: no database, no React.
//
// Reads Jake's résumé template (\resumeSubheading, \resumeItem, \resumeProjectHeading),
// moderncv (\cventry, \cvitem, \cvlanguage, \name, \phone, \social …), Awesome-CV
// (\cventry with five arguments, \cvskill, \position, \mobile …) and plain article
// files with \section + itemize. The file's own \newcommand macros are expanded
// first, so a renamed or extended template still reads.

import type { CvContact } from "@/db/schema/cv"
import type { EntryKind } from "../schema"
import {
  clean,
  cleanUrl,
  collectMacros,
  expandMacros,
  itemNodes,
  parseLatex,
  plain,
  renderInline,
  some,
  stripComments,
  type Node,
} from "./latex-nodes"

export type ParsedProfile = {
  fullName: string
  headline: string
  location: string
  summary: string
  contacts: CvContact[]
}

export type ExperienceFields = { role: string; organization: string; location: string; startOn: string; endOn: string; description: string }
export type EducationFields = { institution: string; degree: string; location: string; startOn: string; endOn: string; description: string }
export type SkillFields = { name: string; category: string }
export type LanguageFields = { name: string; level: string }

export type ParsedEntry =
  | { kind: "experience"; section: string; fields: ExperienceFields; notes: string[] }
  | { kind: "education"; section: string; fields: EducationFields; notes: string[] }
  | { kind: "skills"; section: string; fields: SkillFields; notes: string[] }
  | { kind: "languages"; section: string; fields: LanguageFields; notes: string[] }

export type ParsedResume = {
  profile: ParsedProfile
  entries: ParsedEntry[]
  /** Things left out or guessed, in words the owner can act on. */
  warnings: string[]
}

/** Field limits from ../schema (kept here so the parser stays dependency-free). */
const LIMITS = {
  fullName: 120,
  headline: 160,
  location: 120,
  summary: 2000,
  role: 160,
  organization: 160,
  institution: 160,
  degree: 160,
  description: 4000,
  skill: 80,
  category: 60,
  language: 60,
  level: 60,
  contactLabel: 40,
  contactValue: 200,
  contacts: 12,
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6,
  jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11,
  november: 11, dec: 12, december: 12,
}

type DatePoint = { ym: string; yearOnly: boolean } | "present"

const pad = (n: number) => String(n).padStart(2, "0")

function parseDatePoint(input: string): DatePoint | null {
  const s = input.trim().toLowerCase().replace(/[.,]+$/, "").replace(/\s+/g, " ")
  if (/^(present|current|now|today|ongoing|to date|till date|till now)$/.test(s)) return "present"
  let m = /^([a-z]+)\.? ?'?(\d{4})$/.exec(s)
  if (m && MONTHS[m[1]!]) return { ym: `${m[2]}-${pad(MONTHS[m[1]!]!)}`, yearOnly: false }
  m = /^(\d{1,2})[/.](\d{4})$/.exec(s)
  if (m && +m[1]! >= 1 && +m[1]! <= 12) return { ym: `${m[2]}-${pad(+m[1]!)}`, yearOnly: false }
  m = /^(\d{4})[/.-](\d{1,2})$/.exec(s)
  if (m && +m[2]! >= 1 && +m[2]! <= 12) return { ym: `${m[1]}-${pad(+m[2]!)}`, yearOnly: false }
  m = /^(\d{4})$/.exec(s)
  if (m) return { ym: `${m[1]}-01`, yearOnly: true }
  return null
}

export type DateRange = { startOn: string; endOn: string; yearOnly: boolean }

/**
 * "Oct 2021 – Mar 2022", "Sep 2023 -- Jun 2026 (Expected)", "2025 – Present",
 * "Graduated 2022", "since 03/2020" → "YYYY-MM" strings ("" when absent).
 * A single date is an end date ("Graduated 2022"), unless it says "since".
 * Null when nothing in it reads as a date.
 */
export function parseDateRange(input: string): DateRange | null {
  let s = input.replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim()
  if (!s) return null
  let mode: "end" | "start" = "end"
  const since = /^(since|from|starting|started)\b:?\s*/i.exec(s)
  if (since) {
    mode = "start"
    s = s.slice(since[0].length)
  }
  s = s.replace(/^(graduated|graduation|expected|completed|finished|until|class of|ended)\b:?\s*/i, "")
  const parts = s.split(/\s*[–—]\s*|\s+-+\s+|\s+(?:to|until|till)\s+|(?<=\d)-(?=\d{4}\b|present|now|current)/i).filter(Boolean)
  const points = parts.map(parseDatePoint)
  const ymOf = (p: DatePoint | null | undefined) => (p && p !== "present" ? p.ym : "")
  const yearOnly = points.some((p) => p && p !== "present" && p.yearOnly)
  if (parts.length === 2 && points[0] && points[1]) {
    if (points[0] === "present") return null
    return { startOn: ymOf(points[0]), endOn: ymOf(points[1]), yearOnly }
  }
  if (parts.length === 1 && points[0] && points[0] !== "present") {
    return mode === "start" ? { startOn: ymOf(points[0]), endOn: "", yearOnly } : { startOn: "", endOn: ymOf(points[0]), yearOnly }
  }
  return null
}

// ---------------------------------------------------------------------------
// Structure: sections, headings, items, label/value pairs
// ---------------------------------------------------------------------------

type Ev =
  | { t: "section"; title: string }
  | { t: "heading"; cmd: string; args: Node[][] }
  | { t: "item"; nodes: Node[]; depth: number }
  | { t: "pair"; label: Node[]; value: Node[] }
  | { t: "line"; nodes: Node[] }

const SECTION = new Set(["section", "cvsection", "subsection", "section*"])
const HEADING = new Set(["resumeSubheading", "resumeSubSubheading", "resumeProjectHeading", "cventry"])
const LIST = /^(itemize|enumerate|description|compactitem|compactenum|cvitems|cventries|cvhonors|cvskills|highlights|onecolentry)$/

const isStructural = (n: Node) =>
  n.t === "cmd"
    ? n.name === "item" || SECTION.has(n.name) || HEADING.has(n.name) || /^(resumeItem|resumeSubItem|cvitem|cvitemwithcomment|cvdoubleitem|cvlistitem|cvlistdoubleitem|cvlanguage|cvcomputer|cvskill|cvhonor)$/.test(n.name)
    : n.t === "env" && LIST.test(n.name)

function walk(nodes: Node[], emit: (e: Ev) => void, depth = 0) {
  let line: Node[] = []
  let item: Node[] | null = null
  const flush = () => {
    if (item && plain(item)) emit({ t: "item", nodes: item, depth })
    else if (line.length && plain(line)) emit({ t: "line", nodes: line })
    item = null
    line = []
  }
  const visit = (n: Node): void => {
    if (n.t === "cmd") {
      if (SECTION.has(n.name) && n.args[0]) {
        flush()
        // \subsection inside a section is a sub-group: keep it as a line, not a new section.
        if (n.name === "subsection") emit({ t: "line", nodes: n.args[0] })
        else emit({ t: "section", title: plain(n.args[0]) })
        return
      }
      if (HEADING.has(n.name)) {
        flush()
        emit({ t: "heading", cmd: n.name, args: n.args })
        // moderncv/Awesome-CV keep the bullets in the last argument
        if (n.name === "cventry") {
          const desc = n.args.length >= 6 ? n.args[5] : n.args.length === 5 ? n.args[4] : undefined
          const grade = n.args.length >= 6 ? n.args[4] : undefined
          if (grade && plain(grade)) emit({ t: "line", nodes: grade })
          if (desc) walk(desc, emit, depth + 1)
        }
        return
      }
      if (n.name === "resumeItem" || n.name === "resumeSubItem" || n.name === "cvlistitem") {
        flush()
        emit({ t: "item", nodes: itemNodes(n), depth })
        return
      }
      if (n.name === "cvlistdoubleitem") {
        flush()
        for (const a of n.args) emit({ t: "item", nodes: a, depth })
        return
      }
      if (n.name === "cvitem" || n.name === "cvskill") {
        flush()
        const [label = [], value = []] = n.args
        if (plain(label)) emit({ t: "pair", label, value })
        else emit({ t: "line", nodes: value })
        return
      }
      if (n.name === "cvitemwithcomment" || n.name === "cvlanguage") {
        flush()
        const [label = [], value = [], comment = []] = n.args
        const extra: Node[] = plain(comment) ? [{ t: "text", v: " (" }, ...comment, { t: "text", v: ")" }] : []
        emit({ t: "pair", label, value: [...value, ...extra] })
        return
      }
      if (n.name === "cvdoubleitem" || n.name === "cvcomputer") {
        flush()
        const [a = [], b = [], c = [], d = []] = n.args
        if (plain(a)) emit({ t: "pair", label: a, value: b })
        if (plain(c)) emit({ t: "pair", label: c, value: d })
        return
      }
      if (n.name === "cvhonor") {
        flush()
        emit({ t: "item", nodes: n.args.flatMap((a, i) => (i ? [{ t: "text", v: ", " } as Node, ...a] : a)), depth })
        return
      }
      if (n.name === "item") {
        flush()
        item = n.opt[0] ? [{ t: "cmd", name: "textbf", opt: [], args: [[{ t: "text", v: n.opt[0] }]] }, { t: "text", v: " " }] : []
        return
      }
      if ((n.name === "\\" || n.name === "newline") && !item) {
        flush()
        return
      }
    }
    if (n.t === "env" && LIST.test(n.name)) {
      flush()
      walk(n.c, emit, depth + 1)
      return
    }
    if ((n.t === "group" || n.t === "env") && some(n.c, isStructural)) {
      // A wrapper such as \small{\item …} or \begin{center}: look inside, same list.
      for (const c of n.c) visit(c)
      return
    }
    if (n.t === "par") {
      if (!item) flush()
      return
    }
    if (item) item.push(n)
    else line.push(n)
  }
  for (const n of nodes) visit(n)
  flush()
}

/** Flattens plain groups so labels inside {…} line up with their values. */
function flatten(nodes: Node[]): Node[] {
  return nodes.flatMap((n) => (n.t === "group" ? flatten(n.c) : [n]))
}

const LABEL_CMDS = new Set(["textbf", "textsc", "emph", "textit", "underline"])

/**
 * "\textbf{Languages:} JavaScript, TypeScript \\ \textbf{Tools}: Git" →
 * [{label: "Languages", value: "JavaScript, TypeScript"}, {label: "Tools", value: "Git"}].
 * Null when the nodes have no such labels.
 */
export function splitLabeled(nodes: Node[]): { label: string; value: string }[] | null {
  const flat = flatten(nodes)
  const labelAt: number[] = []
  flat.forEach((n, i) => {
    if (n.t !== "cmd" || !LABEL_CMDS.has(n.name) || !n.args[0]) return
    const text = plain(n.args[0])
    if (!text || text.length > 60) return
    const next = flat[i + 1]
    const nextText = next ? (next.t === "text" ? next.v : next.t === "group" ? plain(next.c) : next.t === "cell" ? "&" : "") : ""
    if (text.endsWith(":") || /^\s*[:&]/.test(nextText) || next?.t === "cell") labelAt.push(i)
  })
  if (labelAt.length === 0) {
    // "Languages: JavaScript, TypeScript" with no bold
    const pairs = clean(renderInline(nodes))
      .split(/\n+/)
      .map((l) => /^([^:]{1,40}):\s*(.+)$/.exec(l.trim()))
      .filter((m): m is RegExpExecArray => Boolean(m))
      .map((m) => ({ label: m[1]!.trim(), value: trimValue(m[2]!) }))
    return pairs.length ? pairs : null
  }
  return labelAt.map((at, k) => {
    const label = plain((flat[at] as Extract<Node, { t: "cmd" }>).args[0]!).replace(/:$/, "").trim()
    const value = plain(flat.slice(at + 1, labelAt[k + 1] ?? flat.length))
    return { label, value: trimValue(value) }
  })
}

const trimValue = (s: string) => s.replace(/^[\s:&|·•–-]+/, "").replace(/[\s|·•;,]+$/, "").trim()

/** "JavaScript (ES6+), TypeScript; SQL" → ["JavaScript (ES6+)", "TypeScript", "SQL"]. Separators inside brackets don't split. */
export function splitList(s: string): string[] {
  const out: string[] = []
  let depth = 0
  let current = ""
  for (const ch of s) {
    if (ch === "(" || ch === "[") depth++
    if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1)
    if (depth === 0 && /[,;|·•\n]/.test(ch)) {
      out.push(current)
      current = ""
    } else current += ch
  }
  out.push(current)
  return out.map((p) => p.trim().replace(/\.$/, "").trim()).filter(Boolean)
}

// ---------------------------------------------------------------------------
// Sections → kinds
// ---------------------------------------------------------------------------

type SectionKind = "summary" | "experience" | "projects" | "education" | "skills" | "languages" | "other"

export function classifySection(title: string): SectionKind {
  const t = title
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z& ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
  if (/^(summary|professional summary|profile|professional profile|about|about me|objective|career objective|personal statement|overview|introduction)$/.test(t) || /\bsummary\b/.test(t)) return "summary"
  if (/^((spoken|foreign|human) )?languages?( skills| proficiency)?$/.test(t)) return "languages"
  if (/education|academic|qualification|studies|schooling|degrees?\b/.test(t)) return "education"
  if (/experience|employment|work|career|internship|positions|jobs?\b/.test(t)) return "experience"
  if (/project|volunteer|leadership|activit|extracurricular|portfolio/.test(t)) return "projects"
  if (/skill|technolog|technical|competenc|tools|stack|expertise|proficienc|languages/.test(t)) return "skills"
  return "other"
}

const ROLE_WORDS = /\b(developer|engineer|intern|internship|assistant|manager|analyst|designer|lead|consultant|specialist|researcher|director|officer|coordinator|architect|administrator|founder|co-founder|ceo|cto|head|programmer|scientist|technician|associate|trainee|tutor|teacher|freelance|freelancer|owner|volunteer|representative|advisor|executive|president|member)\b/i
const ORG_WORDS = /\b(llc|llp|inc|ltd|gmbh|corp|corporation|company|co\.|s\.r\.o|a\.s|ag|plc|group|bank|agency|studio|labs?|technologies|solutions|university|college|school|institute)\b|s\.r\.o\.|a\.s\./i
const DEGREE_WORDS = /\b(bachelor|master|b\.?\s?sc|m\.?\s?sc|bsc|msc|b\.?a\.?|m\.?a\.?|b\.?s\.?|m\.?s\.?|ph\.?\s?d|mba|degree|diploma|associate|certificate|certification|high school diploma|engineering degree|ing\.|bc\.|mgr\.)(?=\W|$)/i
const SCHOOL_WORDS = /\b(university|college|school|institute|academy|gymnasium|lyceum|polytechnic|univerzita|vysok[aá]|škola|skola)\b/i

// ---------------------------------------------------------------------------
// Header: name and contacts
// ---------------------------------------------------------------------------

const SIZE = new Set(["Huge", "huge", "LARGE", "Large", "Huge*"])

/** The name: what follows \Huge (or \LARGE …) in its group; else the header's first bold text. */
function findName(nodes: Node[]): { name: string; node: Node } | null {
  const search = (list: Node[], owner: Node | null): { name: string; node: Node } | null => {
    const sizeAt = list.findIndex((n) => n.t === "cmd" && SIZE.has(n.name))
    if (sizeAt >= 0) {
      const rest = list.slice(sizeAt + 1)
      // "{\Huge Name} \\ …": the name ends at the group; in a flat run, at the first break.
      const stop = rest.findIndex((n) => (n.t === "cmd" && (n.name === "\\" || n.name === "newline")) || n.t === "par")
      const name = plain(stop >= 0 ? rest.slice(0, stop) : rest)
      if (name) return { name, node: owner ?? list[sizeAt]! }
    }
    for (const n of list) {
      const children = n.t === "group" || n.t === "env" ? n.c : n.t === "cmd" ? n.args.flat() : null
      if (!children) continue
      const found = search(n.t === "cmd" ? (n.args[0] ?? []) : children, n)
      if (found) return found
    }
    return null
  }
  const sized = search(nodes, null)
  if (sized) return sized
  let bold: { name: string; node: Node } | null = null
  some(nodes, (n) => {
    if (!bold && n.t === "cmd" && n.name === "textbf" && n.args[0] && plain(n.args[0])) bold = { name: plain(n.args[0]), node: n }
    return Boolean(bold)
  })
  return bold
}

type Segment = { nodes: Node[]; icons: string[] }

const SEPARATOR_TEXT = /\s*(?:\||·|•|⋄|◦|∙)\s*/

/** Splits the header into pieces at |, ·, \\, \quad, \hfill, & …, remembering icons. */
function segments(nodes: Node[], skip: Node | null): Segment[] {
  const out: Segment[] = []
  let current: Segment = { nodes: [], icons: [] }
  const cut = () => {
    if (current.nodes.length || current.icons.length) out.push(current)
    current = { nodes: [], icons: [] }
  }
  const visit = (list: Node[]) => {
    for (const n of list) {
      if (n === skip) {
        cut()
        continue
      }
      if (n.t === "math") {
        const m = plain([n])
        if (!m || /^[|·•⋄◦∙~\s]*$/.test(m)) cut()
        else current.nodes.push(n)
      } else if (n.t === "text") {
        const pieces = n.v.split(SEPARATOR_TEXT)
        pieces.forEach((p, i) => {
          if (i > 0) cut()
          if (p) current.nodes.push({ t: "text", v: p })
        })
      } else if (n.t === "cell" || n.t === "par") cut()
      else if (n.t === "cmd") {
        if (/^(\\|newline|quad|qquad|hfill|textbar|cdot|textbullet|bullet|enskip|linebreak|par|hspace|vspace|smallskip|medskip|bigskip)$/.test(n.name)) cut()
        else if (/^(fa[A-Z]|fa$|faicon|icon|Letter|Mobilefone|Telefon|Email|Mundus|ding|Phone|Envelope|Github|Linkedin)/.test(n.name)) {
          current.icons.push(n.name === "faicon" || n.name === "icon" ? (n.raw?.[0] ?? "") : n.name)
        } else if (n.name === "href" || n.name === "url" || LABEL_CMDS.has(n.name) || n.args.length === 0) current.nodes.push(n)
        else visit(n.args.flat())
      } else if (n.t === "group" || n.t === "env") visit(n.c)
    }
  }
  visit(nodes)
  cut()
  return out
}

const EMAIL = /^[\w.+-]+@[\w-]+(\.[\w-]+)+$/
const PHONE = /^\+?[\d\s().-]{7,}$/
const DOMAIN = /^(https?:\/\/)?(www\.)?[\w-]+(\.[\w-]+)+(\/\S*)?$/i

export function contactLabel(url: string, icons: string[] = []): string {
  const u = url.toLowerCase()
  const icon = icons.join(" ").toLowerCase()
  if (u.startsWith("mailto:") || /envelope|email|letter|faat/.test(icon)) return "Email"
  if (u.startsWith("tel:") || /phone|mobile|telefon/.test(icon)) return "Phone"
  if (/linkedin\./.test(u) || /linkedin/.test(icon)) return "LinkedIn"
  if (/github\./.test(u) || /github/.test(icon)) return "GitHub"
  if (/gitlab\./.test(u)) return "GitLab"
  if (/(twitter|x)\.com\//.test(u)) return "X"
  if (/t\.me\//.test(u) || /telegram/.test(icon)) return "Telegram"
  if (/stackoverflow\./.test(u)) return "Stack Overflow"
  if (/behance\./.test(u)) return "Behance"
  if (/dribbble\./.test(u)) return "Dribbble"
  return "Website"
}

function hrefsIn(nodes: Node[]): { url: string; text: string }[] {
  const out: { url: string; text: string }[] = []
  some(nodes, (n) => {
    if (n.t === "cmd" && n.name === "href") out.push({ url: cleanUrl(n.raw?.[0] ?? ""), text: plain(n.args[1] ?? []) })
    if (n.t === "cmd" && n.name === "url") out.push({ url: cleanUrl(n.raw?.[0] ?? ""), text: cleanUrl(n.raw?.[0] ?? "") })
    return false
  })
  return out
}

function normalizeUrl(url: string) {
  if (/^(https?:\/\/|mailto:|tel:)/i.test(url)) return url
  if (EMAIL.test(url)) return `mailto:${url}`
  if (DOMAIN.test(url)) return `https://${url}`
  return ""
}

const telOf = (value: string) => `tel:${value.replace(/[^\d+]/g, "")}`

// ---------------------------------------------------------------------------
// The whole résumé
// ---------------------------------------------------------------------------

/** Parses a LaTeX résumé into profile, entries and warnings. Never throws. */
export function parseLatexResume(source: string): ParsedResume {
  try {
    return parseResume(source)
  } catch {
    // The parser recurses per brace group and environment: thousands of them
    // nested (a stray "{" pasted many times) overflow the stack. No résumé nests
    // like that, so say so instead of failing the preview as a connection error.
    return {
      profile: { fullName: "", headline: "", location: "", summary: "", contacts: [] },
      entries: [],
      warnings: ["This text couldn’t be read: its braces or environments nest far too deep. Check for unclosed { or \\begin."],
    }
  }
}

function parseResume(source: string): ParsedResume {
  const warnings: string[] = []
  const profile: ParsedProfile = { fullName: "", headline: "", location: "", summary: "", contacts: [] }
  const entries: ParsedEntry[] = []

  const stripped = stripComments(source.replace(/\r\n?/g, "\n"))
  const { macros, rest } = collectMacros(stripped)
  const begin = rest.indexOf("\\begin{document}")
  const end = rest.lastIndexOf("\\end{document}")
  const hasDocument = begin >= 0
  const preambleSrc = hasDocument ? rest.slice(0, begin) : ""
  const bodySrc = hasDocument ? rest.slice(begin + "\\begin{document}".length, end > begin ? end : undefined) : rest
  const documentClass = /\\documentclass(?:\[[^\]]*\])?\{([^}]*)\}/.exec(rest)?.[1]?.trim() ?? ""

  const preamble = parseLatex(expandMacros(preambleSrc, macros), macros)
  const body = parseLatex(expandMacros(bodySrc, macros), macros)

  if (/\\(input|include)\{/.test(bodySrc)) {
    warnings.push("The file pulls in other files with \\input or \\include. Only this file was read; paste the others' content too to import them.")
  }

  // --- moderncv / Awesome-CV personal data (anywhere in the file) ---------
  const all = [...preamble, ...body]
  const contacts: CvContact[] = []
  const addContact = (label: string, value: string, url: string) => {
    const v = value.trim()
    if (!v) return
    const u = normalizeUrl(url.trim())
    if (contacts.some((c) => (u && c.url ? c.url === u : c.value === v))) return
    contacts.push({ label, value: v, ...(u ? { url: u } : {}) })
  }
  const firstName: string[] = []
  some(all, (n) => {
    if (n.t !== "cmd") return false
    const arg = (i: number) => plain(n.args[i] ?? [])
    switch (n.name) {
      case "name":
        if (!profile.fullName) profile.fullName = [arg(0), arg(1)].filter(Boolean).join(" ")
        break
      case "firstname":
        firstName[0] = arg(0)
        break
      case "familyname":
      case "lastname":
        firstName[1] = arg(0)
        break
      case "title":
        if (documentClass === "moderncv" && !profile.headline) profile.headline = arg(0)
        break
      case "position":
        if (!profile.headline) profile.headline = arg(0).replace(/\s*[·|]\s*/g, " · ")
        break
      case "address":
        if (!profile.location) profile.location = n.args.map((a) => plain(a)).filter(Boolean).join(", ")
        break
      case "phone":
      case "mobile":
        addContact("Phone", arg(0), telOf(arg(0)))
        break
      case "email":
        addContact("Email", arg(0), `mailto:${arg(0)}`)
        break
      case "homepage":
        addContact("Website", arg(0), arg(0))
        break
      case "github":
        addContact("GitHub", arg(0), `https://github.com/${arg(0)}`)
        break
      case "gitlab":
        addContact("GitLab", arg(0), `https://gitlab.com/${arg(0)}`)
        break
      case "linkedin":
        addContact("LinkedIn", arg(0), `https://www.linkedin.com/in/${arg(0)}`)
        break
      case "twitter":
        addContact("X", arg(0), `https://x.com/${arg(0)}`)
        break
      case "social": {
        const kind = (n.opt[0] ?? "").toLowerCase()
        const handle = arg(0)
        const base: Record<string, [string, string]> = {
          linkedin: ["LinkedIn", "https://www.linkedin.com/in/"],
          github: ["GitHub", "https://github.com/"],
          gitlab: ["GitLab", "https://gitlab.com/"],
          twitter: ["X", "https://x.com/"],
          telegram: ["Telegram", "https://t.me/"],
          stackoverflow: ["Stack Overflow", "https://stackoverflow.com/users/"],
        }
        const [label, prefix] = base[kind] ?? ["Website", ""]
        addContact(label, handle, prefix ? prefix + handle.replace(/^@/, "") : handle)
        break
      }
      case "quote":
        if (!profile.summary) profile.summary = arg(0)
        break
    }
    return false
  })
  if (!profile.fullName && (firstName[0] || firstName[1])) profile.fullName = firstName.filter(Boolean).join(" ")

  // --- Header (body before the first section) --------------------------------
  const firstSection = body.findIndex((n) => some([n], (x) => x.t === "cmd" && SECTION.has(x.name) && x.name !== "subsection"))
  const header = firstSection >= 0 ? body.slice(0, firstSection) : []
  const content = firstSection >= 0 ? body.slice(firstSection) : body
  // \makecvtitle / \makecvheader print what the preamble said: nothing more to read.
  const found = header.length ? findName(header) : null
  if (found && !profile.fullName) profile.fullName = found.name
  for (const seg of segments(header, found?.node ?? null)) {
    const text = plain(seg.nodes)
    const links = hrefsIn(seg.nodes)
    if (links.length) {
      for (const link of links) addContact(contactLabel(link.url, seg.icons), link.text || link.url.replace(/^(mailto:|tel:|https?:\/\/(www\.)?)/, ""), link.url)
      continue
    }
    if (!text || text === profile.fullName) continue
    const icons = seg.icons.join(" ").toLowerCase()
    if (EMAIL.test(text)) addContact("Email", text, `mailto:${text}`)
    else if (PHONE.test(text) && /\d{3}/.test(text)) addContact("Phone", text, telOf(text))
    else if (/map|location|home|globe-?europe|mundus|building/.test(icons) && !/globe$/.test(icons) && !profile.location) profile.location = text
    else if (DOMAIN.test(text) && /\./.test(text)) addContact(contactLabel(text, seg.icons), text, text)
    else if (!profile.location && /,/.test(text) && !/\d{3}/.test(text) && text.length <= LIMITS.location) profile.location = text
    else if (!profile.headline && !/\d/.test(text) && text.length <= LIMITS.headline) profile.headline = text
    else warnings.push(`Header text “${text}” wasn’t recognised and was left out.`)
  }
  profile.contacts = contacts

  // --- Sections ---------------------------------------------------------------
  let section = { title: "", kind: "other" as SectionKind }
  let entry: Extract<ParsedEntry, { kind: "experience" | "education" }> | null = null
  let bullets: { text: string; depth: number }[] = []
  const summary: string[] = []
  const stray = new Map<string, number>()
  const skipped = new Set<string>()

  const closeEntry = () => {
    if (!entry) return
    const min = Math.min(...bullets.map((b) => b.depth).filter((d) => d >= 0), Infinity)
    const lines = bullets.map((b) => (b.depth < 0 ? b.text : `${"  ".repeat(Math.max(0, b.depth - min))}- ${b.text}`))
    const head = entry.fields.description ? [entry.fields.description] : []
    entry.fields.description = clip([...head, ...lines].join("\n").trim(), LIMITS.description, `the description of “${titleOf(entry)}”`, warnings)
    entries.push(entry)
    entry = null
    bullets = []
  }

  const dates = (text: string, notes: string[]) => {
    if (!text.trim()) return { startOn: "", endOn: "" }
    const range = parseDateRange(text)
    if (!range) {
      notes.push(`Couldn’t read the dates “${text}”; set them in the editor.`)
      return { startOn: "", endOn: "" }
    }
    if (range.yearOnly) notes.push("Only the year is given, so the month is set to January.")
    // A range that runs backwards ("2023 – 2021") is a slip: keep both dates, the earlier one first.
    // Clearing the end instead would show a finished job as ongoing.
    if (range.startOn && range.endOn && range.endOn < range.startOn) {
      notes.push(`The dates “${text.trim()}” run backwards, so they were swapped; check them in the editor.`)
      return { startOn: range.endOn, endOn: range.startOn }
    }
    return { startOn: range.startOn, endOn: range.endOn }
  }

  const startEntry = (cmd: string, args: Node[][]) => {
    closeEntry()
    const a = args.map((x) => plain(x))
    const notes: string[] = []
    const kind = section.kind === "education" ? "education" : "experience"
    if (section.kind === "projects") notes.push(`From “${section.title}”.`)
    let title = ""
    let org = ""
    let location = ""
    let when = ""
    let description = ""
    if (cmd === "resumeSubheading") {
      const [p0 = "", p1 = "", p2 = "", p3 = ""] = a
      // Templates disagree on whether the dates sit top right or bottom right.
      if (p3 && parseDateRange(p3)) [when, location] = [p3, p1]
      else if (p1 && parseDateRange(p1)) [when, location] = [p1, p3]
      else [when, location] = [p3, p1]
      ;[org, title] = [p0, p2]
      // Which of the two lines is the role (or degree)? Default: the bold line is the place.
      const titleish = kind === "education" ? DEGREE_WORDS : ROLE_WORDS
      const placeish = kind === "education" ? SCHOOL_WORDS : ORG_WORDS
      const score = (s: string) => (titleish.test(s) ? 1 : 0) - (placeish.test(s) ? 1 : 0)
      if (score(p0) > score(p2)) [org, title] = [p2, p0]
    } else if (cmd === "resumeSubSubheading") {
      const prev = [...entries].reverse().find((e) => e.kind === kind)
      title = a[0] ?? ""
      when = a[1] ?? ""
      if (prev && prev.kind === "experience") [org, location] = [prev.fields.organization, prev.fields.location]
      if (prev && prev.kind === "education") [org, location] = [prev.fields.institution, prev.fields.location]
    } else if (cmd === "resumeProjectHeading") {
      const head = args[0] ?? []
      const text = a[0] ?? ""
      const bar = text.search(/\s*[|·]\s*/)
      const boldName = (() => {
        let name = ""
        some(head, (n) => {
          if (!name && n.t === "cmd" && n.name === "textbf" && n.args[0]) name = plain(n.args[0])
          return Boolean(name)
        })
        return name
      })()
      title = boldName || (bar >= 0 ? text.slice(0, bar) : text)
      const stack = bar >= 0 ? text.slice(bar).replace(/^\s*[|·]\s*/, "") : text.slice(title.length).replace(/^\s*[|·,:–-]\s*/, "")
      if (stack) description = `Stack: ${stack}`
      when = a[1] ?? ""
    } else if (cmd === "cventry") {
      if (args.length >= 6) {
        // moderncv: {dates}{title}{employer}{city}{grade}{description}
        ;[when = "", title = "", org = "", location = ""] = a
      } else {
        // Awesome-CV: {position}{organization}{location}{dates}{description}
        ;[title = "", org = "", location = "", when = ""] = a
      }
    }
    if (!title && org) [title, org] = [org, ""]
    const period = dates(when, notes)
    const what = title || org || "an entry"
    if (kind === "education") {
      entry = {
        kind,
        section: section.title,
        notes,
        fields: {
          institution: clip(title === "" ? org : org || title, LIMITS.institution, `the school of “${what}”`, warnings),
          degree: clip(org ? title : "", LIMITS.degree, `the degree of “${what}”`, warnings),
          location: clip(location, LIMITS.location, `the location of “${what}”`, warnings),
          ...period,
          description,
        },
      }
    } else {
      entry = {
        kind,
        section: section.title,
        notes,
        fields: {
          role: clip(title, LIMITS.role, `the role “${what}”`, warnings),
          organization: clip(org, LIMITS.organization, `the organization of “${what}”`, warnings),
          location: clip(location, LIMITS.location, `the location of “${what}”`, warnings),
          ...period,
          description,
        },
      }
    }
  }

  const addSkill = (category: string, names: string[]) => {
    for (const name of names) {
      const notes: string[] = []
      entries.push({
        kind: "skills",
        section: section.title,
        notes,
        fields: { name: clip(name, LIMITS.skill, `the skill “${name}”`, warnings), category: clip(category, LIMITS.category, `the skill group “${category}”`, warnings) },
      })
    }
  }

  const addLanguage = (name: string, level: string) => {
    if (!name) return
    entries.push({
      kind: "languages",
      section: section.title,
      notes: [],
      fields: { name: clip(name, LIMITS.language, `the language “${name}”`, warnings), level: clip(level, LIMITS.level, `the level of “${name}”`, warnings) },
    })
  }

  const languageChunk = (chunk: string) => {
    const m = /^(.+?)\s*(?::|–|—|\s-\s|\()\s*(.+?)\)?$/.exec(chunk)
    if (m) addLanguage(m[1]!.trim(), m[2]!.trim())
    else addLanguage(chunk.trim(), "")
  }

  const onContent = (nodes: Node[], asItem: boolean, depth: number) => {
    switch (section.kind) {
      case "experience":
      case "projects":
      case "education": {
        if (!entry) {
          stray.set(section.title, (stray.get(section.title) ?? 0) + 1)
          return
        }
        const text = clean(renderInline(nodes, { markdown: true })).replace(/\s*\n+\s*/g, " ")
        if (text) bullets.push({ text, depth: asItem ? depth : -1 })
        return
      }
      case "skills": {
        const pairs = splitLabeled(nodes)
        if (pairs) for (const p of pairs) addSkill(p.label, splitList(p.value))
        else addSkill("", splitList(plain(nodes)))
        return
      }
      case "languages": {
        const pairs = splitLabeled(nodes)
        if (pairs) for (const p of pairs) addLanguage(p.label, p.value)
        else for (const chunk of splitList(plain(nodes))) languageChunk(chunk)
        return
      }
      case "summary": {
        const text = plain(nodes)
        if (text) summary.push(text)
        return
      }
      default:
        if (section.title) skipped.add(section.title)
    }
  }

  walk(content, (ev) => {
    switch (ev.t) {
      case "section":
        closeEntry()
        section = { title: ev.title, kind: classifySection(ev.title) }
        if (section.kind === "other") skipped.add(ev.title)
        return
      case "heading":
        if (section.kind === "experience" || section.kind === "projects" || section.kind === "education") startEntry(ev.cmd, ev.args)
        else if (section.kind === "other") skipped.add(section.title)
        else onContent(ev.args.flatMap((a, i) => (i ? [{ t: "text", v: ", " } as Node, ...a] : a)), false, 0)
        return
      case "item":
        onContent(ev.nodes, true, ev.depth)
        return
      case "line":
        onContent(ev.nodes, false, 0)
        return
      case "pair": {
        const label = plain(ev.label).replace(/:$/, "")
        const value = plain(ev.value)
        if (section.kind === "skills") addSkill(label, splitList(value))
        else if (section.kind === "languages") addLanguage(label, trimValue(value))
        else if (section.kind === "summary") summary.push(value)
        else if (entry) bullets.push({ text: `**${label}:** ${clean(renderInline(ev.value, { markdown: true }))}`, depth: 0 })
        else onContent([{ t: "text", v: `${label}: ` }, ...ev.value], false, 0)
        return
      }
    }
  })
  closeEntry()

  if (summary.length && !profile.summary) profile.summary = summary.join("\n\n")
  for (const [title, n] of stray) warnings.push(`${n} ${n === 1 ? "line" : "lines"} in “${title}” sat outside any entry and ${n === 1 ? "was" : "were"} left out.`)
  for (const title of skipped) warnings.push(`“${title}” has no matching CV section, so it was left out.`)

  profile.fullName = clip(profile.fullName, LIMITS.fullName, "the name", warnings)
  profile.headline = clip(profile.headline, LIMITS.headline, "the headline", warnings)
  profile.location = clip(profile.location, LIMITS.location, "the location", warnings)
  profile.summary = clip(profile.summary, LIMITS.summary, "the summary", warnings)
  profile.contacts = profile.contacts.map((c) => ({
    label: c.label.slice(0, LIMITS.contactLabel),
    value: c.value.slice(0, LIMITS.contactValue),
    ...(c.url && c.url.length <= 500 ? { url: c.url } : {}),
  }))
  if (profile.contacts.length > LIMITS.contacts) {
    warnings.push(`Only the first ${LIMITS.contacts} contacts fit; ${profile.contacts.length - LIMITS.contacts} left out.`)
    profile.contacts = profile.contacts.slice(0, LIMITS.contacts)
  }

  if (!profile.fullName && entries.length === 0) {
    warnings.push("Nothing in this text looks like a résumé: no name, no sections with entries.")
  }

  return { profile, entries: entries.filter(hasRequired), warnings }
}

function hasRequired(e: ParsedEntry) {
  if (e.kind === "experience") return Boolean(e.fields.role)
  if (e.kind === "education") return Boolean(e.fields.institution)
  return Boolean(e.fields.name)
}

function titleOf(e: ParsedEntry) {
  return e.kind === "experience" ? e.fields.role : e.kind === "education" ? e.fields.institution : e.fields.name
}

function clip(value: string, max: number, what: string, warnings: string[]) {
  const v = value.trim()
  if (v.length <= max) return v
  warnings.push(`Shortened ${what} to ${max} characters.`)
  return `${v.slice(0, max - 1).trimEnd()}…`
}

export type { EntryKind }
