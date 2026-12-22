// Email → Inbox: turning a forwarded email (as the Cloudflare Email Worker in
// infra/cloudflare/email-inbox sends it) into an inbox item's text and link,
// and the rules for which senders and attachments are accepted. Pure and
// client-safe; the storing lives in ../email.ts.
//
// Nothing from an email is ever rendered as HTML: an HTML-only body is turned
// into plain text here (tags dropped, entities decoded), and the app shows
// item text as text.

import { parseIcs } from "@/modules/calendar/lib/ics-parse"
import { formatIsoDate, formatTime, utcDate, wallClock } from "@/modules/calendar/lib/zoned"
import { cleanFileName, extensionOf } from "@/modules/files/lib/validation"

/** The whole message as received (the Worker refuses bigger ones). */
export const MAX_EMAIL_BYTES = 10 * 1024 * 1024
/** At most this many attachments are stored per email. */
export const MAX_EMAIL_ATTACHMENTS = 10
/** inbox_items.text holds at most 10 000 characters. */
const MAX_ITEM_CHARS = 10_000
/** HTML beyond this is not read (a newsletter's text fits well within it). */
export const MAX_HTML_CHARS = 1_000_000

// ---------------------------------------------------------------------------
// Senders
// ---------------------------------------------------------------------------

const ADDRESS = /^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$/

/** "me@x.com, Me@Y.org" → ["me@x.com", "me@y.org"]: lower-case, valid addresses only. */
export function parseSenderList(value: string | null | undefined): string[] {
  const list = (value ?? "")
    .split(/[\s,;]+/)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => ADDRESS.test(s))
  return [...new Set(list)]
}

/** Exact address match, case-insensitive. No wildcards: each address is listed. */
export function senderAllowed(address: string, allowed: readonly string[]) {
  const a = address.trim().toLowerCase()
  return ADDRESS.test(a) && allowed.includes(a)
}

/**
 * "inbox+task@anwar-os.com" → "task": with plus addressing an email can skip
 * the inbox and be filed straight away. Unknown tags are ignored.
 */
export function plusTag(to: string): "task" | "note" | "idea" | null {
  const local = to.trim().toLowerCase().split("@")[0] ?? ""
  const tag = local.split("+")[1] ?? ""
  return tag === "task" || tag === "note" || tag === "idea" ? tag : null
}

// ---------------------------------------------------------------------------
// HTML → text
// ---------------------------------------------------------------------------

const NAMED_ENTITIES: Record<string, string> = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  lsquo: "‘",
  rsquo: "’",
  sbquo: "‚",
  ldquo: "“",
  rdquo: "”",
  bdquo: "„",
  laquo: "«",
  raquo: "»",
  bull: "•",
  middot: "·",
  copy: "©",
  reg: "®",
  trade: "™",
  euro: "€",
  pound: "£",
  yen: "¥",
  cent: "¢",
  times: "×",
  deg: "°",
  shy: "",
  zwnj: "",
  zwj: "",
}

export function decodeEntities(text: string): string {
  return text.replace(/&(#[xX][0-9a-fA-F]{1,6}|#\d{1,7}|[a-zA-Z]{2,8});/g, (match, entity: string) => {
    if (entity.startsWith("#")) {
      const hex = entity[1] === "x" || entity[1] === "X"
      const cp = hex ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10)
      const control = (cp < 32 && cp !== 9 && cp !== 10) || (cp >= 127 && cp < 160)
      const valid = cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) && !control
      return valid ? String.fromCodePoint(cp) : ""
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? match
  })
}

// Control characters (but tab and newline), zero-width and bidi-override
// characters: invisible, and the latter can make text read differently.
const INVISIBLE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF\u00AD]/g

/** Line endings normalised, invisible characters dropped, runs of spaces and blank lines collapsed. */
export function tidyText(text: string, { trimLines = false } = {}): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(INVISIBLE, "")
    .replace(/\u00A0/g, " ")
    .split("\n")
    .map((line) => {
      const collapsed = line.replace(/[ \t\f\v]+/g, " ")
      return trimLines ? collapsed.trim() : collapsed.trimEnd()
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

const stripTags = (html: string) => html.replace(/<[^>]*>/g, "")
// Stands in for a paragraph break while tags are replaced; decoded entities can't produce it.
const PARAGRAPH = "\u0001"

/**
 * Plain text of an HTML email body. Never rendered, only read: scripts,
 * styles and the head go, links keep their address in brackets, block
 * elements become line breaks, every other tag is dropped and entities are
 * decoded last (so "&lt;b&gt;" stays the text "<b>").
 */
export function htmlToText(html: string, max = MAX_HTML_CHARS): string {
  let s = html.slice(0, max).replaceAll(PARAGRAPH, "")
  s = s.replace(/<!--[\s\S]*?-->/g, "")
  s = s.replace(/<(head|style|script|title|noscript|template|svg|object|iframe)\b[\s\S]*?<\/\1\s*>/gi, "")
  // An unclosed one hides the rest of the document.
  s = s.replace(/<(style|script)\b[\s\S]*$/i, "")
  s = s.replace(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi, (_, attrs: string, inner: string) => {
    const href = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs)
    const url = decodeEntities((href?.[1] ?? href?.[2] ?? href?.[3] ?? "").trim())
    if (!/^https?:\/\/\S+$/i.test(url)) return inner
    const label = decodeEntities(stripTags(inner)).replace(/\s+/g, " ").trim()
    if (!label) return ` ${url} `
    if (label === url || label.replace(/\/$/, "") === url.replace(/\/$/, "") || url.includes(label)) return ` ${url} `
    return `${inner} (${url})`
  })
  // Paragraph-like elements are separated by a blank line (marked with
  // PARAGRAPH until the end), every other block by a line break.
  s = s.replace(/<br\s*\/?>/gi, "\n")
  s = s.replace(/<li\b[^>]*>/gi, "\n• ")
  s = s.replace(/<\/?(p|h[1-6]|table|blockquote|ul|ol|pre|hr)\b[^>]*>/gi, PARAGRAPH)
  s = s.replace(/<\/?(div|tr|tbody|thead|section|article|header|footer|li|dl|dt|dd|center)\b[^>]*>/gi, "\n")
  s = s.replace(/<\/t[dh]\s*>/gi, " ")
  return decodeEntities(stripTags(s))
    .split(PARAGRAPH)
    .map((chunk) => tidyText(chunk, { trimLines: true }).replace(/\n{2,}/g, "\n"))
    .filter(Boolean)
    .join("\n\n")
}

// ---------------------------------------------------------------------------
// Forwards, quotes, signatures
// ---------------------------------------------------------------------------

/** "Fwd: Re: Invoice" → "Invoice". */
export function cleanSubject(subject: string): string {
  let s = tidyText(subject).replace(/\s+/g, " ")
  for (let i = 0; i < 5; i++) {
    const next = s.replace(/^\s*(?:fwd?|fw|re|aw|wg|tr|rv|vs|sv|odp|re\[\d+\]|пересл|ответ)\s*:\s*/i, "")
    if (next === s) break
    s = next
  }
  return s.trim()
}

export type ForwardedHeaders = { from: string | null; date: string | null; subject: string | null }

const FORWARD_MARKER = [
  /^-{2,}\s*forwarded message\s*-{2,}$/i, // Gmail
  /^begin forwarded message:$/i, // Apple Mail
  /^-{2,}\s*original message\s*-{2,}$/i, // Outlook, Thunderbird
  /^-{2,}\s*пересылаемое сообщение\s*-{2,}$/i,
  /^_{10,}$/, // Outlook on the web: a rule, then From:/Sent:
]
const HEADER_LINE = /^\*?(from|date|sent|subject|to|cc|reply-to|от|дата|тема|кому)\*?\s*:\s*\*?\s*(.*)$/i

/**
 * Splits a forwarded email into what the owner wrote above it, the original
 * message's From / Date / Subject, and the original body. null when the text
 * isn't a forward.
 */
export function splitForward(text: string): { note: string; headers: ForwardedHeaders; body: string } | null {
  const lines = text.split("\n")
  for (let i = 0; i < lines.length; i++) {
    if (!FORWARD_MARKER.some((re) => re.test(lines[i]!.trim()))) continue
    const headers: ForwardedHeaders = { from: null, date: null, subject: null }
    let j = i + 1
    while (j < lines.length && !lines[j]!.trim()) j++
    let seen = 0
    let last = ""
    for (; j < lines.length; j++) {
      const line = lines[j]!.trim()
      if (!line) {
        if (seen) break
        continue
      }
      const header = HEADER_LINE.exec(line)
      if (header) {
        seen++
        last = header[1]!.toLowerCase()
        const value = header[2]!.replace(/\*+$/, "").trim()
        if ((last === "from" || last === "от") && !headers.from) headers.from = value
        else if ((last === "date" || last === "sent" || last === "дата") && !headers.date) headers.date = value
        else if ((last === "subject" || last === "тема") && !headers.subject) headers.subject = value
        continue
      }
      // A long To / Cc list wrapped onto the next line.
      if (seen && ["to", "cc", "кому"].includes(last) && line.includes("@")) continue
      break
    }
    if (!headers.from) continue
    return {
      note: lines.slice(0, i).join("\n").trim(),
      headers,
      body: lines.slice(j).join("\n").trim(),
    }
  }
  return null
}

/** "Jane Doe <jane@x.com>" → "Jane Doe"; "<jane@x.com>" → "jane@x.com". */
export function senderName(from: string): string {
  const match = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(from)
  if (!match) return from.replace(/[<>]/g, "").trim()
  return match[1]!.trim() || match[2]!.trim()
}

const ATTRIBUTION = /(wrote|написал\(?а?\)?|napsal\(?a?\)?|schrieb|a écrit|escribió|scrisse)\s*:\s*$/i
const ATTRIBUTION_START = /^\s*(on|am|le|el|il|dne)\s/i
const MOBILE_FOOTER =
  /^(sent from my (iphone|ipad|android|samsung|galaxy|pixel|mobile)\b.*|sent from (mail|outlook|yahoo mail) for .*|get outlook for (ios|android).*|отправлено с (iphone|ipad|моего .*)|odesláno z (iphonu|ipadu|mého .*))$/i

/**
 * Drops quoted reply history ("> …" lines and the "On … wrote:" line above
 * them), a signature after the "-- " delimiter (if it's short) and
 * "Sent from my iPhone" footers. `trimmed` says whether anything went.
 */
export function stripQuotesAndSignature(text: string): { text: string; trimmed: boolean } {
  const lines = text.split("\n")
  const keep: string[] = []
  let trimmed = false
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (/^\s*>/.test(line)) {
      trimmed = true
      // The attribution line(s) just above the quote, maybe with a blank line between.
      while (keep.length && !keep.at(-1)!.trim()) keep.pop()
      const prev = keep.at(-1) ?? ""
      if (ATTRIBUTION.test(prev)) {
        keep.pop()
        // Gmail wraps a long one: "On Mon, 21 Dec 2026 at 14:05 Jane <" / "jane@x.com> wrote:".
        if (!ATTRIBUTION_START.test(prev) && ATTRIBUTION_START.test(keep.at(-1) ?? "")) keep.pop()
      }
      continue
    }
    if (MOBILE_FOOTER.test(line.trim())) {
      trimmed = true
      continue
    }
    keep.push(line)
  }
  // RFC 3676 signature delimiter: "-- " on its own line, with a short signature after it.
  const sig = keep.findLastIndex((l) => /^-- ?$/.test(l))
  if (sig >= 0 && keep.length - sig <= 20) {
    keep.splice(sig)
    trimmed = true
  }
  return { text: tidyText(keep.join("\n")), trimmed }
}

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------

const URL_G = /https?:\/\/[^\s<>"'()\]]+[^\s<>"'.,;:!?()\]]/gi

/**
 * The link of a "look at this" email: exactly one distinct web link and
 * little else (at most 280 characters of other text). null otherwise.
 */
export function sharedLink(text: string): string | null {
  const urls = [...new Set(text.match(URL_G) ?? [])]
  if (urls.length !== 1) return null
  const url = urls[0]!
  if (url.length > 2000) return null
  const rest = text.replaceAll(url, " ").replace(/\s+/g, " ").trim()
  return rest.length <= 280 ? url : null
}

// ---------------------------------------------------------------------------
// Attachments
// ---------------------------------------------------------------------------

/** What an email may leave in Files: PDFs, photos and calendar invites. */
const EMAIL_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  heic: "image/heic",
  heif: "image/heif",
  ics: "text/calendar",
}
const EMAIL_MIMES = new Set(Object.values(EMAIL_TYPES))
const MIME_ALIASES: Record<string, string> = {
  "image/jpg": "image/jpeg",
  "image/pjpeg": "image/jpeg",
  "application/ics": "text/calendar",
  "application/x-pdf": "application/pdf",
}
const GENERIC = new Set(["", "application/octet-stream", "application/x-download", "binary/octet-stream"])

const ascii = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to))

const AVIF_BRANDS = new Set(["avif", "avis"])
// HEIC (HEVC-coded) images and sequences, then the generic HEIF image brands.
const HEIF_BRANDS = new Set(["heic", "heix", "heim", "heis", "hevc", "hevx", "hevm", "hevs", "mif1", "msf1"])

/**
 * An ISO-BMFF file (an "ftyp" box first) as a photo: AVIF or HEIC/HEIF by the
 * brands it declares, else null. MP4 and QuickTime videos use the same box
 * format, with other brands.
 */
function isobmffImage(bytes: Uint8Array): string | null {
  const size = ((bytes[0]! << 24) | (bytes[1]! << 16) | (bytes[2]! << 8) | bytes[3]!) >>> 0
  const end = Math.min(size, bytes.byteLength, 256)
  const brands = [ascii(bytes, 8, 12)]
  for (let at = 16; at + 4 <= end; at += 4) brands.push(ascii(bytes, at, at + 4))
  if (brands.some((b) => AVIF_BRANDS.has(b))) return "image/avif"
  if (brands.some((b) => HEIF_BRANDS.has(b))) return "image/heic"
  return null
}

/** What the bytes actually are, for the types above. */
function sniff(bytes: Uint8Array): string | null {
  if (ascii(bytes, 0, 1024).includes("%PDF-")) return "application/pdf"
  if (bytes[0] === 0x89 && ascii(bytes, 1, 4) === "PNG") return "image/png"
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg"
  if (/^GIF8[79]a$/.test(ascii(bytes, 0, 6))) return "image/gif"
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") return "image/webp"
  if (ascii(bytes, 4, 8) === "ftyp") return isobmffImage(bytes)
  const head = new TextDecoder().decode(bytes.subarray(0, 256)).replace(/^\uFEFF/, "").trimStart()
  if (/^BEGIN:VCALENDAR/i.test(head)) return "text/calendar"
  return null
}

export type AttachmentVerdict = { ok: true; mime: string; name: string } | { ok: false; reason: "type" | "empty" }

/**
 * Whether an attachment is kept, under which type and name. The type the
 * email claims must be one of the kept ones and match the file's first bytes.
 */
export function checkAttachment(filename: string | null, reported: string, bytes: Uint8Array): AttachmentVerdict {
  if (!bytes.byteLength) return { ok: false, reason: "empty" }
  const type = (reported.toLowerCase().split(";")[0] ?? "").trim()
  const normal = MIME_ALIASES[type] ?? type
  const claimed = EMAIL_MIMES.has(normal) ? normal : GENERIC.has(normal) ? EMAIL_TYPES[extensionOf(filename ?? "")] : undefined
  if (!claimed) return { ok: false, reason: "type" }
  const actual = sniff(bytes)
  const family = (m: string) => (m === "image/heif" ? "image/heic" : m)
  if (!actual || family(actual) !== family(claimed)) return { ok: false, reason: "type" }
  const ext = Object.entries(EMAIL_TYPES).find(([, m]) => m === claimed)![0]
  let name = cleanFileName(filename ?? "", `attachment.${ext}`)
  if (!EMAIL_TYPES[extensionOf(name)]) name = cleanFileName(`${name}.${ext}`)
  return { ok: true, mime: claimed, name }
}

// ---------------------------------------------------------------------------
// Calendar invites
// ---------------------------------------------------------------------------

/**
 * An invite's one event as a line the inbox's Event button reads
 * ("Team sync 2026-12-23 14:00-15:00", in the owner's zone). null when the
 * file holds no event or several.
 */
export function inviteLine(ics: string, timeZone: string): string | null {
  const { events } = parseIcs(ics, timeZone, 2)
  if (events.length !== 1) return null
  const event = events[0]!
  const title = event.title.replace(/\s+/g, " ").trim().slice(0, 150) || "Event"
  if (event.allDay) return `${title} ${formatIsoDate(utcDate(event.start))}`
  const start = wallClock(event.start, timeZone)
  const end = wallClock(event.end, timeZone)
  const sameDay = start.year === end.year && start.month === end.month && start.day === end.day
  const range = sameDay && event.end > event.start ? `${formatTime(start)}-${formatTime(end)}` : formatTime(start)
  return `${title} ${formatIsoDate(start)} ${range}`
}

// ---------------------------------------------------------------------------
// The item
// ---------------------------------------------------------------------------

export type EmailContent = {
  subject: string
  /** text/plain body, if the email had one. */
  text: string | null
  /** text/html body, used only when there is no plain text. */
  html: string | null
}

export type ItemExtras = {
  /** From inviteLine(): becomes the first line, so "Event" files it. */
  invite?: string | null
  /** Lines about attachments that weren't kept. */
  notes?: string[]
}

function clip(text: string, max: number) {
  if (text.length <= max) return text
  const cut = text.lastIndexOf(" ", max - 2)
  return `${text.slice(0, cut > max * 0.8 ? cut : max - 2).trimEnd()} …`
}

/**
 * The inbox item for an email: the subject as the first line, then (for a
 * forward) who sent the original and when, what the owner wrote, and the
 * body with quoted history and signatures left out. A "look at this" email
 * keeps its one link as the item's link. Fits inbox_items.text.
 */
export function composeEmailItem(email: EmailContent, extras: ItemExtras = {}): { text: string; url: string | null } {
  const raw = email.text?.trim() ? tidyText(email.text) : email.html ? htmlToText(email.html) : ""
  const forward = splitForward(raw)
  const note = stripQuotesAndSignature(forward ? forward.note : raw)
  const body = forward ? stripQuotesAndSignature(forward.body) : { text: "", trimmed: false }

  const subject = cleanSubject(email.subject) || cleanSubject(forward?.headers.subject ?? "")
  let content = [note.text, body.text].filter(Boolean).join("\n\n")
  const url = sharedLink(content)
  if (url) content = tidyText(content.replaceAll(url, " "))

  const title = (subject || (content.split("\n")[0] ?? "").trim() || (url ? "" : "Email")).slice(0, 300)
  if (!subject && title && content.startsWith(title)) content = content.slice(title.length).trim()

  const head: string[] = []
  if (extras.invite) head.push(extras.invite)
  if (title) head.push(title)
  if (forward?.headers.from) {
    const who = senderName(forward.headers.from).slice(0, 200)
    const when = forward.headers.date ? `, ${forward.headers.date.slice(0, 80)}` : ""
    head.push(`From ${who}${when}`)
  }
  const tail: string[] = [...(extras.notes ?? [])]
  if (note.trimmed || body.trimmed) tail.push("(Quoted replies and signature left out.)")

  const fixed = [head.join("\n"), tail.join("\n")].filter(Boolean)
  const budget = MAX_ITEM_CHARS - fixed.join("\n\n").length - 4
  const parts = [head.join("\n"), content ? clip(content, Math.max(0, budget)) : "", tail.join("\n")]
  const text = parts.filter(Boolean).join("\n\n").slice(0, MAX_ITEM_CHARS).trim()
  return { text, url }
}
