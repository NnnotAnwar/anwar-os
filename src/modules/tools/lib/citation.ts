/**
 * Reference formatting for theses: ČSN ISO 690:2022 (numeric and name–date
 * systems) and APA 7. Hand-written templates, no CSL engine.
 *
 * ISO rules follow the free Výklad normy ČSN ISO 690 (Citace.com working group,
 * CC BY 4.0, updated 2025-09-30) and the MZK library's guide (2026-03):
 *   https://www.citace.com/Vyklad-CSN-ISO-690-2022.pdf
 *   https://www.mzk.cz/sites/default/files/2026-03/Citace%20-%20CSN%20ISO%20690%20-%20vyd.%202022.pdf
 *
 * Output is rich text: runs of plain or italic text, so the UI can render it and
 * the clipboard can carry an HTML copy that pastes into Word with italics.
 */

export type SourceType = "book" | "chapter" | "article" | "web" | "thesis" | "standard"
export type ThesisKind = "bachelor" | "master" | "doctoral"
export type CitationLang = "cs" | "en"
export type CitationStyle = "iso-numeric" | "iso-name-date" | "apa"

export type Creator = { kind: "person"; family: string; given: string } | { kind: "org"; name: string }

export interface Source {
  type: SourceType
  authors: Creator[]
  title: string
  subtitle: string
  edition: string
  series: string
  place: string
  publisher: string
  /** The year, or for a web page the date as written ("2023", "7. 6. 2016", "2023-06-07", "© 2014"). */
  date: string
  /** Read online: adds "Online", the link and the access date. */
  online: boolean
  /** Book title for a chapter, journal for an article, website name for a web page. */
  container: string
  editors: Creator[]
  volume: string
  issue: string
  pages: string
  articleNumber: string
  doi: string
  url: string
  /** YYYY-MM-DD */
  accessed: string
  isbn: string
  issn: string
  thesisKind: ThesisKind
  university: string
  faculty: string
  supervisor: { family: string; given: string }
  standardNumber: string
}

export interface FormatOptions {
  style: CitationStyle
  /** Language of the connective words in ISO output (APA is always English). */
  lang: CitationLang
  /** Surnames and organisation names in capitals (ISO only). */
  caps: boolean
}

export type Run = { text: string; italic?: boolean }
export type Rich = Run[]

export const SOURCE_TYPES: { value: SourceType; label: string }[] = [
  { value: "book", label: "Book" },
  { value: "chapter", label: "Chapter" },
  { value: "article", label: "Article" },
  { value: "web", label: "Web page" },
  { value: "thesis", label: "Thesis" },
  { value: "standard", label: "Standard" },
]

export function emptySource(type: SourceType = "book"): Source {
  return {
    type,
    authors: [{ kind: "person", family: "", given: "" }],
    title: "",
    subtitle: "",
    edition: "",
    series: "",
    place: "",
    publisher: "",
    date: "",
    online: type === "web",
    container: "",
    editors: [],
    volume: "",
    issue: "",
    pages: "",
    articleNumber: "",
    doi: "",
    url: "",
    accessed: "",
    isbn: "",
    issn: "",
    thesisKind: "bachelor",
    university: "",
    faculty: "",
    supervisor: { family: "", given: "" },
    standardNumber: "",
  }
}

/* ---------------------------------------------------------------- words */

const WORDS = {
  cs: {
    and: "a",
    available: "Dostupné z",
    alsoAvailable: "Dostupné také z",
    cited: "cit.",
    noDate: "[bez data]",
    volume: "roč.",
    issue: "č.",
    page: "s.",
    pages: "s.",
    article: "článek",
    editor: "(ed.)",
    editors: "(ed.)",
    supervisor: "vedoucí práce",
    thesis: { bachelor: "bakalářská práce", master: "diplomová práce", doctoral: "disertační práce" },
  },
  en: {
    and: "and",
    available: "Available from",
    alsoAvailable: "Also available from",
    cited: "cited",
    noDate: "[no date]",
    volume: "vol.",
    issue: "no.",
    page: "p.",
    pages: "pp.",
    article: "article",
    editor: "(ed.)",
    editors: "(eds.)",
    supervisor: "supervisor",
    thesis: { bachelor: "bachelor's thesis", master: "master's thesis", doctoral: "doctoral thesis" },
  },
} as const

/* -------------------------------------------------------------- helpers */

const clean = (text: string) => text.replace(/\s+/g, " ").trim()
const upper = (text: string) => text.toLocaleUpperCase("cs")
const capitalize = (text: string) => (text ? text[0]!.toLocaleUpperCase("cs") + text.slice(1) : text)
const endsSentence = (text: string) => /[.?!]$/.test(text.trimEnd())

/** Hyphens between page numbers become en dashes: "113-131" → "113–131". */
export function pageRange(pages: string): string {
  return clean(pages).replace(/\s*[-‐‑‒–—]+\s*/g, "–")
}

/** A DOI however it was pasted ("doi:10.1/x", "https://dx.doi.org/10.1/x") → "10.1/x", or "" if it isn't one. */
export function normalizeDoi(raw: string): string {
  const doi = raw
    .trim()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
    .replace(/^doi:\s*/i, "")
    .trim()
  return /^10\.\d{4,9}\/\S+$/.test(doi) ? doi : ""
}

export const doiUrl = (doi: string) => `https://doi.org/${doi}`

/** The first four-digit year in a date as written, or "". */
export function yearOf(date: string): string {
  return /\b(\d{4})\b/.exec(date)?.[1] ?? ""
}

/** A date that says more than the year (so the name–date system keeps it in the entry). */
const isFullDate = (date: string) => clean(date) !== "" && clean(date) !== yearOf(date)

function isEmptyCreator(c: Creator): boolean {
  return c.kind === "person" ? !clean(c.family) && !clean(c.given) : !clean(c.name)
}

export function creatorsOf(list: Creator[]): Creator[] {
  return list.filter((c) => !isEmptyCreator(c))
}

/** Builds an entry from sentences; each sentence gets its closing full stop unless it already ends in . ? or !. */
class Entry {
  private runs: Rich = []

  sentence(...parts: (Run | string | false | null | undefined)[]) {
    const runs = parts
      .filter((p): p is Run | string => typeof p === "string" ? p !== "" : !!p && p.text !== "")
      .map((p) => (typeof p === "string" ? { text: p } : p))
    if (!runs.length) return this
    if (this.runs.length) this.runs.push({ text: " " })
    this.runs.push(...runs)
    const last = runs[runs.length - 1]!
    if (!endsSentence(last.text)) this.runs.push({ text: "." })
    return this
  }

  /** Appends without a full stop (APA's closing DOI/URL). */
  raw(text: string) {
    if (!text) return this
    if (this.runs.length) this.runs.push({ text: " " })
    this.runs.push({ text })
    return this
  }

  done(): Rich {
    // Merge neighbours with the same style so the HTML stays tidy.
    const out: Rich = []
    for (const run of this.runs) {
      const prev = out[out.length - 1]
      if (prev && !!prev.italic === !!run.italic) prev.text += run.text
      else out.push({ ...run })
    }
    return out
  }
}

const italic = (text: string): Run => ({ text, italic: true })

function fullTitle(s: Source): string {
  const title = clean(s.title)
  const sub = clean(s.subtitle)
  if (!sub) return title
  // A title that already ends in ? or ! takes no colon.
  return /[?!]$/.test(title) ? `${title} ${sub}` : `${title}: ${sub}`
}

/* ----------------------------------------------------------- ISO 690 */

/** "NOVÁK, Jan" — or "Univerzita Karlova: Filozofická fakulta" → "UNIVERZITA KARLOVA: Filozofická fakulta". */
function isoName(c: Creator, caps: boolean): string {
  if (c.kind === "org") {
    const name = clean(c.name)
    if (!caps) return name
    const [head, ...rest] = name.split(": ")
    return [upper(head!), ...rest].join(": ")
  }
  const family = caps ? upper(clean(c.family)) : clean(c.family)
  const given = clean(c.given)
  return given ? `${family}, ${given}` : family
}

/** Up to five creators, "; " between and "a"/"and" before the last; six or more: the first five and "et al." */
export function isoCreators(list: Creator[], lang: CitationLang, caps: boolean): string {
  const names = creatorsOf(list).map((c) => isoName(c, caps))
  if (names.length === 0) return ""
  if (names.length > 5) return `${names.slice(0, 5).join("; ")} et al.`
  if (names.length === 1) return names[0]!
  return `${names.slice(0, -1).join("; ")} ${WORDS[lang].and} ${names[names.length - 1]}`
}

/** Edition as typed; a bare number becomes "2. vyd." / "2nd ed." */
function isoEdition(edition: string, lang: CitationLang): string {
  const e = clean(edition)
  if (!/^\d+$/.test(e)) return e
  return lang === "cs" ? `${e}. vyd.` : `${ordinal(Number(e))} ed.`
}

function ordinal(n: number): string {
  const tens = n % 100
  const suffix = tens >= 11 && tens <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")
  return `${n}${suffix}`
}

function isoPages(pages: string, lang: CitationLang): string {
  const p = pageRange(pages)
  if (!p) return ""
  const w = WORDS[lang]
  return `${p.includes("–") || p.includes(",") ? w.pages : w.page} ${p}`
}

/** "Praha: Grada, 2020" with whichever parts exist. */
function imprint(place: string, publisher: string, date: string): string {
  const head = [clean(place), clean(publisher)].filter(Boolean).join(": ")
  return [head, clean(date)].filter(Boolean).join(", ")
}

function availability(e: Entry, s: Source, lang: CitationLang) {
  const w = WORDS[lang]
  const doi = normalizeDoi(s.doi)
  const link = doi ? doiUrl(doi) : clean(s.url)
  if (s.online) {
    if (link) e.sentence(`${w.available}: ${link}`)
    if (s.accessed) e.sentence(`[${w.cited} ${s.accessed}]`)
  } else if (link) {
    e.sentence(`${w.alsoAvailable}: ${link}`)
  }
}

function formatIso(s: Source, lang: CitationLang, caps: boolean, nameDate: boolean): Rich {
  const w = WORDS[lang]
  const e = new Entry()
  const creators = isoCreators(s.authors, lang, caps)
  const title = fullTitle(s)
  const year = yearOf(s.date) || (nameDate ? w.noDate : "")
  // Name–date keeps the year right after the creator; numeric keeps it in the imprint.
  const imprintDate = nameDate ? (s.type === "web" && isFullDate(s.date) ? clean(s.date) : "") : clean(s.date)
  const titleItalic = s.type !== "chapter" && s.type !== "article"

  if (creators) {
    e.sentence(nameDate ? `${creators}, ${year}` : creators)
  }
  const titleText = s.type === "standard" && clean(s.standardNumber) ? `${clean(s.standardNumber)}, ${title}` : title
  if (!creators && nameDate) e.sentence(titleItalic ? italic(titleText) : titleText, `, ${year}`)
  else e.sentence(titleItalic ? italic(titleText) : titleText)

  switch (s.type) {
    case "book":
    case "standard": {
      if (s.online) e.sentence("Online")
      e.sentence(isoEdition(s.edition, lang))
      e.sentence(clean(s.series))
      e.sentence(imprint(s.place, s.publisher, imprintDate))
      if (clean(s.isbn)) e.sentence(`ISBN ${clean(s.isbn)}`)
      break
    }
    case "chapter": {
      if (s.online) e.sentence("Online")
      const editors = creatorsOf(s.editors)
      if (editors.length) {
        e.sentence(`In: ${isoCreators(editors, lang, caps)} ${editors.length > 1 ? w.editors : w.editor}`)
        e.sentence(italic(clean(s.container)))
      } else {
        e.sentence("In: ", italic(clean(s.container)))
      }
      e.sentence(isoEdition(s.edition, lang))
      e.sentence(clean(s.series))
      e.sentence([imprint(s.place, s.publisher, imprintDate), isoPages(s.pages, lang)].filter(Boolean).join(", "))
      if (clean(s.isbn)) e.sentence(`ISBN ${clean(s.isbn)}`)
      break
    }
    case "article": {
      if (s.online) e.sentence("Online")
      e.sentence(italic(clean(s.container)))
      const numbering = [
        clean(s.volume) && `${w.volume} ${clean(s.volume)}`,
        clean(s.issue) && `${w.issue} ${pageRange(s.issue)}`,
        isoPages(s.pages, lang),
        clean(s.articleNumber) && `${w.article} ${clean(s.articleNumber)}`,
      ].filter(Boolean)
      if (nameDate) e.sentence(capitalize(numbering.join(", ")))
      else e.sentence([clean(s.date), ...numbering].filter(Boolean).join(", "))
      if (clean(s.issn)) e.sentence(`ISSN ${clean(s.issn)}`)
      break
    }
    case "web": {
      e.sentence("Online")
      // When the author is the site itself, the site name is left out.
      const site = clean(s.container)
      const sameAsAuthor = creatorsOf(s.authors).some((c) => c.kind === "org" && clean(c.name).toLowerCase() === site.toLowerCase())
      if (site && !sameAsAuthor) e.sentence(site)
      e.sentence(imprint(s.place, s.publisher, imprintDate))
      break
    }
    case "thesis": {
      const kind = w.thesis[s.thesisKind]
      e.sentence(s.online ? `Online, ${kind}` : capitalize(kind))
      const sup = s.supervisor
      if (clean(sup.family)) {
        const name = [clean(sup.given), caps ? upper(clean(sup.family)) : clean(sup.family)].filter(Boolean).join(" ")
        e.sentence(`${name} (${w.supervisor})`)
      }
      const school = [clean(s.university), clean(s.faculty)].filter(Boolean).join(", ")
      const head = [clean(s.place), school].filter(Boolean).join(": ")
      e.sentence([head, imprintDate].filter(Boolean).join(", "))
      break
    }
  }
  availability(e, s, lang)
  return e.done()
}

/* -------------------------------------------------------------- APA 7 */

/** "Jan Pavel" → "J. P.", "Jean-Paul" → "J.-P.", "D." stays. */
export function initials(given: string): string {
  return clean(given)
    .split(" ")
    .filter(Boolean)
    .map((part) =>
      part
        .split("-")
        .filter(Boolean)
        .map((p) => `${p[0]!.toLocaleUpperCase("cs")}.`)
        .join("-"),
    )
    .join(" ")
}

function apaName(c: Creator): string {
  if (c.kind === "org") return clean(c.name)
  const init = initials(c.given)
  return init ? `${clean(c.family)}, ${init}` : clean(c.family)
}

/** APA 7: up to 20 names, "&" before the last; 21 or more: the first 19, ". . .", the last. */
export function apaCreators(list: Creator[]): string {
  const names = creatorsOf(list).map(apaName)
  if (names.length === 0) return ""
  if (names.length === 1) return names[0]!
  if (names.length > 20) return `${names.slice(0, 19).join(", ")}, . . . ${names[names.length - 1]}`
  return `${names.slice(0, -1).join(", ")}, & ${names[names.length - 1]}`
}

/** Editors in a chapter: natural order, "E. Editor & F. Editor". */
function apaEditors(list: Creator[]): string {
  const names = creatorsOf(list).map((c) =>
    c.kind === "org" ? clean(c.name) : [initials(c.given), clean(c.family)].filter(Boolean).join(" "),
  )
  if (names.length <= 1) return names[0] ?? ""
  if (names.length === 2) return `${names[0]} & ${names[1]}`
  return `${names.slice(0, -1).join(", ")}, & ${names[names.length - 1]}`
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]

/** "2023-06-07" or "7. 6. 2023" → "2023, June 7"; otherwise the year, or "n.d.". */
export function apaDate(date: string, full: boolean): string {
  const year = yearOf(date)
  if (!year) return "n.d."
  if (!full) return year
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(clean(date))
  const cz = /^(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})$/.exec(clean(date))
  const [y, m, d] = iso ? [iso[1], iso[2], iso[3]] : cz ? [cz[3], cz[2], cz[1]] : [year, "", ""]
  const month = MONTHS[Number(m) - 1]
  return month ? `${y}, ${month} ${Number(d)}` : year
}

function apaEdition(edition: string): string {
  const e = clean(edition)
  if (!e || e === "1") return ""
  return /^\d+$/.test(e) ? `${ordinal(Number(e))} ed.` : e
}

function formatApa(s: Source): Rich {
  const e = new Entry()
  const authors = apaCreators(s.authors)
  const title = fullTitle(s)
  const date = `(${apaDate(s.date, s.type === "web")})`
  const doi = normalizeDoi(s.doi)
  const link = doi ? doiUrl(doi) : s.online || s.type === "web" ? clean(s.url) : ""
  const titleItalic = s.type !== "chapter" && s.type !== "article"
  const edition = apaEdition(s.edition)
  const publisher = clean(s.publisher)
  const authorIsPublisher = creatorsOf(s.authors).some((c) => c.kind === "org" && clean(c.name) === publisher)

  // With no author the title moves to the front.
  if (authors) {
    e.sentence(authors.endsWith(".") ? `${authors} ${date}` : `${authors}. ${date}`)
  } else {
    e.sentence(titleItalic ? italic(title) : title)
    e.sentence(date)
  }

  switch (s.type) {
    case "book": {
      if (authors) e.sentence(italic(title), edition && ` (${edition})`)
      else if (edition) e.sentence(`(${edition})`)
      if (!authorIsPublisher) e.sentence(publisher)
      break
    }
    case "standard": {
      const number = clean(s.standardNumber)
      if (authors) e.sentence(italic(title), number && ` (${number})`)
      else if (number) e.sentence(`(${number})`)
      if (!authorIsPublisher) e.sentence(publisher)
      break
    }
    case "chapter": {
      if (authors) e.sentence(title)
      const editors = creatorsOf(s.editors)
      const inner = [edition, pageRange(s.pages) && `pp. ${pageRange(s.pages)}`].filter(Boolean).join(", ")
      e.sentence(
        "In ",
        editors.length ? `${apaEditors(editors)} (${editors.length > 1 ? "Eds." : "Ed."}), ` : "",
        italic(clean(s.container)),
        inner && ` (${inner})`,
      )
      e.sentence(publisher)
      break
    }
    case "article": {
      if (authors) e.sentence(title)
      const volume = clean(s.volume)
      const issue = clean(s.issue)
      const where = pageRange(s.pages) || (clean(s.articleNumber) && `Article ${clean(s.articleNumber)}`)
      e.sentence(
        italic(clean(s.container)),
        volume && ", ",
        volume && italic(volume),
        issue && `(${pageRange(issue)})`,
        where && `, ${where}`,
      )
      break
    }
    case "web": {
      if (authors) e.sentence(italic(title))
      const site = clean(s.container)
      const sameAsAuthor = creatorsOf(s.authors).some((c) => c.kind === "org" && clean(c.name) === site)
      if (site && !sameAsAuthor) e.sentence(site)
      break
    }
    case "thesis": {
      const kind = { bachelor: "bachelor's thesis", master: "master's thesis", doctoral: "doctoral dissertation" }[s.thesisKind]
      const university = clean(s.university)
      const bracket = link ? `[${capitalize(kind)}${university ? `, ${university}` : ""}]` : `[Unpublished ${kind}]`
      if (authors) e.sentence(italic(title), ` ${bracket}`)
      else e.sentence(bracket)
      if (!link) e.sentence(university)
      break
    }
  }
  e.raw(link)
  return e.done()
}

/* ------------------------------------------------------------- public */

export function formatReference(s: Source, options: FormatOptions): Rich {
  if (options.style === "apa") return formatApa(s)
  return formatIso(s, options.lang, options.caps, options.style === "iso-name-date")
}

/** Surname as written (not in capitals) for in-text citations: (Novák, 2024). */
function shortName(c: Creator): string {
  return c.kind === "org" ? clean(c.name) : clean(c.family) || clean(c.given)
}

/**
 * The in-text citation for the name–date system (ISO) or APA: "(Novák, 2024)",
 * "(Novák a Svoboda, 2024)", "(Novák et al., 2024)"; with no author, the title.
 * `narrative` gives "Novák (2024)".
 */
export function inTextNameDate(s: Source, options: Pick<FormatOptions, "style" | "lang">, narrative = false): string {
  const apa = options.style === "apa"
  const names = creatorsOf(s.authors).map(shortName)
  const and = apa ? (narrative ? "and" : "&") : WORDS[options.lang].and
  const who =
    names.length === 0
      ? clean(s.title)
      : names.length === 1
        ? names[0]!
        : names.length === 2
          ? `${names[0]} ${and} ${names[1]}`
          : `${names[0]} et al.`
  const year = yearOf(s.date) || (apa ? "n.d." : WORDS[options.lang].noDate)
  return narrative ? `${who} (${year})` : `(${who}, ${year})`
}

export const inTextNumeric = (n: number) => `[${n}]`

export function toPlain(rich: Rich): string {
  return rich.map((r) => r.text).join("")
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

export function toHtml(rich: Rich): string {
  return rich.map((r) => (r.italic ? `<i>${escapeHtml(r.text)}</i>` : escapeHtml(r.text))).join("")
}

/** What a reference still lacks to be complete for its type (field labels for the UI). */
export function missingFields(s: Source): string[] {
  const missing: string[] = []
  if (!clean(s.title)) missing.push("title")
  if (s.type !== "web" && !yearOf(s.date)) missing.push("year")
  if (s.type === "chapter" && !clean(s.container)) missing.push("book title")
  if (s.type === "article" && !clean(s.container)) missing.push("journal")
  if (s.type === "thesis" && !clean(s.university)) missing.push("university")
  if ((s.type === "book" || s.type === "chapter") && !clean(s.publisher)) missing.push("publisher")
  if (s.online && !normalizeDoi(s.doi) && !clean(s.url)) missing.push("URL or DOI")
  if (s.online && !s.accessed) missing.push("access date")
  if (clean(s.doi) && !normalizeDoi(s.doi)) missing.push("a valid DOI (10.xxxx/…)")
  return missing
}

/* ------------------------------------------------------ list & storage */

export interface SavedReference {
  id: string
  source: Source
}

const collator = new Intl.Collator("cs", { sensitivity: "base", numeric: true })

/**
 * The reference list: alphabetical by the entry's text for the name–date
 * system and APA, in the order added for the numeric system.
 */
export function orderReferences(list: SavedReference[], options: FormatOptions): { item: SavedReference; rich: Rich }[] {
  const rows = list.map((item) => ({ item, rich: formatReference(item.source, options) }))
  if (options.style === "iso-numeric") return rows
  return rows
    .map((row) => ({ row, key: toPlain(row.rich) }))
    .sort((a, b) => collator.compare(a.key, b.key))
    .map(({ row }) => row)
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v)
const str = (v: unknown) => (typeof v === "string" ? v : "")

function readCreators(v: unknown): Creator[] {
  if (!Array.isArray(v)) return []
  return v.flatMap((c): Creator[] => {
    if (!isRecord(c)) return []
    if (c.kind === "org") return [{ kind: "org", name: str(c.name) }]
    return [{ kind: "person", family: str(c.family), given: str(c.given) }]
  })
}

/** Fills a possibly old or partial stored source with defaults. */
export function readSource(v: unknown): Source | null {
  if (!isRecord(v)) return null
  const type = SOURCE_TYPES.some((t) => t.value === v.type) ? (v.type as SourceType) : null
  if (!type) return null
  const base = emptySource(type)
  const out: Source = { ...base }
  for (const key of Object.keys(base) as (keyof Source)[]) {
    const value = v[key]
    if (typeof base[key] === "string" && typeof value === "string") (out as unknown as Record<string, unknown>)[key] = value
  }
  out.online = typeof v.online === "boolean" ? v.online : base.online
  out.authors = readCreators(v.authors)
  out.editors = readCreators(v.editors)
  out.thesisKind = v.thesisKind === "master" || v.thesisKind === "doctoral" ? v.thesisKind : "bachelor"
  const sup = isRecord(v.supervisor) ? v.supervisor : {}
  out.supervisor = { family: str(sup.family), given: str(sup.given) }
  return out
}

export function parseSaved(raw: string | null): SavedReference[] {
  if (!raw) return []
  try {
    const data: unknown = JSON.parse(raw)
    if (!Array.isArray(data)) return []
    return data.flatMap((row): SavedReference[] => {
      if (!isRecord(row) || typeof row.id !== "string") return []
      const source = readSource(row.source)
      return source ? [{ id: row.id, source }] : []
    })
  } catch {
    return []
  }
}

/* -------------------------------------------------------- DOI → form */

function cslText(v: unknown): string {
  const text = Array.isArray(v) ? str(v[0]) : typeof v === "number" ? String(v) : str(v)
  // Crossref titles sometimes carry markup (<i>, <sub>) and stray whitespace.
  return clean(text.replace(/<[^>]+>/g, ""))
}

function cslCreators(v: unknown): Creator[] {
  if (!Array.isArray(v)) return []
  return v.flatMap((c): Creator[] => {
    if (!isRecord(c)) return []
    if (str(c.family)) return [{ kind: "person", family: clean(str(c.family)), given: clean(str(c.given)) }]
    if (str(c.literal) || str(c.name)) return [{ kind: "org", name: clean(str(c.literal) || str(c.name)) }]
    return []
  })
}

function cslDate(v: unknown, full: boolean): string {
  if (!isRecord(v) || !Array.isArray(v["date-parts"]) || !Array.isArray(v["date-parts"][0])) return ""
  const [y, m, d] = (v["date-parts"][0] as unknown[]).map((n) => (typeof n === "number" || typeof n === "string" ? Number(n) : NaN))
  if (!Number.isFinite(y)) return ""
  if (!full || !Number.isFinite(m) || !Number.isFinite(d)) return String(y)
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`
}

const CSL_TYPES: Record<string, SourceType> = {
  "article-journal": "article",
  article: "article",
  "article-magazine": "article",
  "article-newspaper": "article",
  book: "book",
  monograph: "book",
  "edited-book": "book",
  report: "book",
  chapter: "chapter",
  "paper-conference": "chapter",
  "entry-encyclopedia": "chapter",
  "entry-dictionary": "chapter",
  thesis: "thesis",
  dissertation: "thesis",
  webpage: "web",
  "post-weblog": "web",
  post: "web",
  standard: "standard",
}

/**
 * Maps CSL-JSON (what doi.org returns for `Accept: application/vnd.citationstyles.csl+json`)
 * onto a form. Returns null when it isn't a CSL record.
 */
export function sourceFromCsl(json: unknown, base: Source): Source | null {
  if (!isRecord(json) || (!json.title && !json.DOI)) return null
  const type = CSL_TYPES[str(json.type)] ?? (json["container-title"] ? "article" : "book")
  const issued = json.issued ?? json["published-print"] ?? json["published-online"]
  const isbn = cslText(json.ISBN)
  const issn = cslText(json.ISSN)
  const authors = cslCreators(json.author)
  const editors = cslCreators(json.editor)
  const title = cslText(json.title)
  const subtitle = cslText(json.subtitle)
  const doi = normalizeDoi(str(json.DOI)) || base.doi
  return {
    ...emptySource(type),
    // The things a DOI lookup doesn't know stay as they were.
    accessed: base.accessed,
    thesisKind: base.thesisKind,
    online: true,
    // An edited book without authors is credited to its editors.
    authors: authors.length ? authors : type === "book" ? editors : [],
    editors: type === "chapter" ? editors : [],
    title,
    subtitle: subtitle && !title.toLowerCase().includes(subtitle.toLowerCase()) ? subtitle : "",
    edition: cslText(json.edition),
    place: cslText(json["publisher-place"]),
    publisher: cslText(json.publisher),
    date: cslDate(issued, type === "web"),
    container: cslText(json["container-title"]),
    volume: cslText(json.volume),
    issue: cslText(json.issue),
    pages: pageRange(cslText(json.page)),
    articleNumber: cslText(json["article-number"]) || (type === "article" && !json.page ? cslText(json.number) : ""),
    doi,
    url: cslText(json.URL),
    isbn,
    issn,
    university: type === "thesis" ? cslText(json.publisher) : "",
    standardNumber: type === "standard" ? cslText(json.number) : "",
  }
}
