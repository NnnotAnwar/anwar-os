// A note's Markdown body ⇄ the block editor's blocks (BlockNote's JSON shape).
//
// The body stays the stored format: Today's checklist, osbot's closing list
// (which ticks lines by number), /writing, the feeds, search and the MCP tools
// all read it. So the editor must never rewrite text it didn't touch: every
// block remembers the exact lines it came from, and a block that is still what
// it was when the note opened is written back as those lines, byte for byte,
// with the same blank lines around it. Only blocks that were edited, added or
// moved under another parent are written anew.
//
// The dialect is the app's own (src/lib/markdown.tsx and lib/checklist.ts):
// # to ### headings, - * + and 1. lists (indent nests them), "- [ ]" tasks,
// > quotes, ``` code, a line of one ![alt](src) as an image, --- as a rule,
// and inline **bold**, *italic* / _italic_, `code` and [links](…). Anything
// else stays literal text, so it survives an edit too. Pure: no DOM and no
// editor import; blocks.test.ts runs it through a real headless editor.

export type Styles = { bold?: boolean; italic?: boolean; code?: boolean; [style: string]: unknown }
export type StyledText = { type: "text"; text: string; styles: Styles }
export type Link = { type: "link"; href: string; content: StyledText[] }
export type Inline = StyledText | Link

/** A block as the editor reports it (Block) or accepts it (PartialBlock). */
export type NoteBlock = {
  id: string
  type: string
  props: Record<string, unknown>
  content?: unknown
  children: NoteBlock[]
}

/** Where a block came from in the body as it was loaded. */
type Origin = {
  /** The block's own lines (not its children's), exactly as they were. */
  lines: string[]
  /** What came between the previous block's last line and this one: "\n", "\n\n", … */
  before: string
  /** The block before it in document order, children included (null: the first). */
  prev: string | null
  /** The list item it was nested in (null: top level). */
  parent: string | null
  /** "-", "*", "+", "1." or "1)": a list item's marker, kept when the item is rewritten. */
  marker: string | null
}

export type Parsed = {
  blocks: NoteBlock[]
  origins: Map<string, Origin>
  /** Blank lines after the last block (a final newline), or the whole body when it has no blocks. */
  trailing: string
}

/** What an open note keeps so unchanged blocks are written back as they were. */
export type Memory = {
  origins: Map<string, Origin>
  /** Each block's look when the note opened (see fingerprint). */
  prints: Map<string, string>
  trailing: string
  /** The body exactly as loaded. */
  body: string
}

const FENCE = /^\s*```/
const HEADING = /^\s*(#{1,3})\s+(.*)$/
const BULLET = /^(\s*)([-*+])\s+(?:\[([ xX])\](?=\s|$)\s?)?(.*)$/
const NUMBERED = /^(\s*)(\d{1,9})([.)])\s+(.*)$/
const QUOTE = /^\s*>\s?(.*)$/
const RULE = /^ {0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/
const IMAGE = /^\s*!\[([^\]]*)\]\(([^)\s]+)\)\s*$/
const LIST_TYPES = new Set(["bulletListItem", "numberedListItem", "checkListItem"])

const blank = (line: string) => !line.trim()
const indentOf = (line: string) => /^\s*/.exec(line)![0]
/** Tabs count as four columns, like most editors show them. */
const width = (indent: string) => indent.replace(/\t/g, "    ").length

// ---------------------------------------------------------------- inline

// The renderer's inline grammar (src/lib/markdown.tsx), in its order. Bare URLs
// and inline images are matched only so they stay literal text.
const INLINE =
  /(`[^`]+`)|(!\[[^\]]*\]\([^)\s]+\))|\*\*(.+?)\*\*|\[([^\]]+)\]\(([^)\s]+)\)|(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])|\*([^*\s][^*]*?)\*|(?<![\w])_([^_\s][^_]*?)_(?![\w])/g

/** Inline Markdown → styled text and links. */
export function parseInline(text: string, styles: Styles = {}): Inline[] {
  const out: Inline[] = []
  const push = (t: string, s: Styles) => {
    if (!t) return
    const last = out.at(-1)
    if (last?.type === "text" && sameStyles(last.styles, s)) last.text += t
    else out.push({ type: "text", text: t, styles: { ...s } })
  }
  const pushAll = (nodes: Inline[]) => {
    for (const node of nodes) {
      if (node.type === "text") push(node.text, node.styles)
      else out.push(node)
    }
  }
  let last = 0
  for (const m of text.matchAll(INLINE)) {
    const [whole, code, image, bold, linkText, linkUrl, bare, italic, underscored] = m
    push(text.slice(last, m.index), styles)
    // Code takes no other mark: the editor's code style excludes them all, and
    // a text with both (**`x`**) is a schema error that keeps the note from opening.
    if (code) push(code.slice(1, -1), { code: true })
    else if (image || bare) push(whole, styles)
    else if (bold !== undefined) pushAll(parseInline(bold, { ...styles, bold: true }))
    else if (linkText !== undefined) {
      // Code can't sit in a link either ([`x`](…)): its text stays, as plain link text.
      const content = parseInline(linkText, styles)
        .flatMap((n) => (n.type === "text" ? [n] : n.content))
        .map((n) => (n.styles.code ? { ...n, styles: withoutCode(n.styles) } : n))
      out.push({ type: "link", href: linkUrl!, content })
    } else pushAll(parseInline((italic ?? underscored)!, { ...styles, italic: true }))
    last = m.index + whole.length
  }
  push(text.slice(last), styles)
  return out
}

function withoutCode(styles: Styles): Styles {
  const rest = { ...styles }
  delete rest.code
  return rest
}

/** Outermost first. Code is innermost: nothing parses inside backticks. */
const MARKS = ["bold", "italic", "code"] as const
type Mark = (typeof MARKS)[number]
// Italic is decided at the end: _x_ unless a letter touches it, then *x*.
const OPEN: Record<Mark, string> = { bold: "**", italic: "\u0001", code: "`" }
const CLOSE: Record<Mark, string> = { bold: "**", italic: "\u0002", code: "`" }

function sameStyles(a: Styles, b: Styles) {
  return MARKS.every((m) => Boolean(a[m]) === Boolean(b[m]))
}

/**
 * Styled text and links → inline Markdown. Marks open and close only where
 * they change, whitespace stays outside them (the renderer won't read "* x*"
 * as italic), and a line break closes them all (it won't read a mark across
 * lines). Italic is _x_, or *x* next to a letter, so bold italic never turns
 * into the ambiguous ***.
 */
export function inlineToMarkdown(content: unknown): string {
  if (!Array.isArray(content)) return ""
  let out = ""
  let open: Mark[] = []
  let pending = ""
  const closeTo = (count: number) => {
    for (let j = open.length - 1; j >= count; j--) out += CLOSE[open[j]!]
    open = open.slice(0, count)
  }
  const flush = () => {
    out += pending
    pending = ""
  }
  const write = (text: string, styles: Styles) => {
    text.split("\n").forEach((line, n) => {
      if (n > 0) {
        closeTo(0)
        flush()
        out += "\n"
      }
      if (!line.trim()) {
        pending += line
        return
      }
      const want = MARKS.filter((m) => styles[m])
      const [, lead, core, trail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(line)!
      // Keep what's open as long as it's a prefix of what this text wants.
      let keep = 0
      while (keep < open.length && open[keep] === want[keep]) keep++
      closeTo(keep)
      flush()
      out += lead
      for (const m of want.slice(open.length)) out += OPEN[m]
      open = want
      out += core
      pending = trail!
    })
  }
  for (const node of content as Inline[]) {
    if (node?.type === "text") write(node.text, node.styles ?? {})
    else if (node?.type === "link") {
      closeTo(0)
      flush()
      const label = inlineToMarkdown(node.content)
      out += label === node.href ? node.href : `[${label}](${node.href})`
    }
  }
  closeTo(0)
  flush()
  return out.replace(/\u0001([^\u0002]*)\u0002/g, (whole, inner: string, at: number, all: string) => {
    const touches = /\w/.test(all[at - 1] ?? "") || /\w/.test(all[at + whole.length] ?? "") || inner.includes("_")
    return touches ? `*${inner}*` : `_${inner}_`
  })
}

/** The plain text of inline content (no marks). */
export function inlineText(content: unknown): string {
  if (!Array.isArray(content)) return ""
  return (content as Inline[])
    .map((n) => (n?.type === "text" ? n.text : n?.type === "link" ? inlineText(n.content) : ""))
    .join("")
}

// ---------------------------------------------------------------- parse

/**
 * The body as blocks, each remembering the lines it came from. `makeId` gives
 * each block its id up front, so the origins line up with the editor's blocks.
 */
export function markdownToBlocks(body: string, makeId: () => string = () => crypto.randomUUID()): Parsed {
  const lines = body.split("\n")
  const blocks: NoteBlock[] = []
  const origins = new Map<string, Origin>()
  /** Open list items, for nesting by indent. */
  let stack: { indent: number; block: NoteBlock }[] = []
  let prev: string | null = null
  /** Index after the previous block's last line (-1 before the first block). */
  let end = -1
  let i = 0

  const add = (block: NoteBlock, from: number, to: number, marker: string | null = null, parent?: NoteBlock) => {
    const before =
      end === -1
        ? lines
            .slice(0, from)
            .map((l) => `${l}\n`)
            .join("")
        : `\n${lines
            .slice(end, from)
            .map((l) => `${l}\n`)
            .join("")}`
    origins.set(block.id, { lines: lines.slice(from, to), before, prev, parent: parent?.id ?? null, marker })
    ;(parent ? parent.children : blocks).push(block)
    prev = block.id
    end = to
  }
  const block = (type: string, props: Record<string, unknown>, content?: unknown): NoteBlock => ({
    id: makeId(),
    type,
    props,
    ...(content === undefined ? {} : { content }),
    children: [],
  })

  while (i < lines.length) {
    const line = lines[i]!
    if (blank(line)) {
      i++
      continue
    }

    if (FENCE.test(line)) {
      const from = i
      const language = line.trim().slice(3).trim()
      const code: string[] = []
      i++
      while (i < lines.length && !FENCE.test(lines[i]!)) code.push(lines[i++]!)
      if (i < lines.length) i++
      stack = []
      add(block("codeBlock", { language }, [{ type: "text", text: code.join("\n"), styles: {} }]), from, i)
      continue
    }

    const image = IMAGE.exec(line)
    if (image) {
      stack = []
      add(block("image", { url: image[2], caption: image[1]!.trim() }), i, ++i)
      continue
    }

    if (RULE.test(line)) {
      stack = []
      add(block("divider", {}), i, ++i)
      continue
    }

    const heading = HEADING.exec(line)
    if (heading) {
      stack = []
      add(block("heading", { level: heading[1]!.length }, parseInline(heading[2]!.trim())), i, ++i)
      continue
    }

    const bullet = BULLET.exec(line)
    const numbered = bullet ? null : NUMBERED.exec(line)
    if (bullet || numbered) {
      const from = i
      const indent = width((bullet ?? numbered)![1]!)
      // Indented plain lines right under an item continue it (the renderer joins them with a space).
      let text = (bullet ? bullet[4]! : numbered![4]!).trim()
      i++
      while (i < lines.length && !blank(lines[i]!) && /^\s/.test(lines[i]!) && !startsBlock(lines[i]!)) {
        text += ` ${lines[i]!.trim()}`
        i++
      }
      while (stack.length && stack.at(-1)!.indent >= indent) stack.pop()
      const parent = stack.at(-1)?.block
      const siblings = parent ? parent.children : blocks
      const item = bullet
        ? bullet[3] !== undefined
          ? block("checkListItem", { checked: bullet[3] !== " " }, parseInline(text))
          : block("bulletListItem", {}, parseInline(text))
        : block(
            "numberedListItem",
            // A numbered item right after another counts on; the first one says where to start.
            siblings.at(-1)?.type === "numberedListItem" ? {} : { start: Number(numbered![2]) },
            parseInline(text),
          )
      add(item, from, i, bullet ? bullet[2]! : `${numbered![2]}${numbered![3]}`, parent)
      stack.push({ indent, block: item })
      continue
    }

    const quote = QUOTE.exec(line)
    if (quote) {
      const from = i
      const text: string[] = []
      while (i < lines.length && QUOTE.test(lines[i]!)) text.push(QUOTE.exec(lines[i++]!)![1]!.trim())
      stack = []
      add(block("quote", {}, parseInline(text.join("\n"))), from, i)
      continue
    }

    // A paragraph: plain lines up to a blank one or the start of another block.
    const from = i
    const text: string[] = []
    while (i < lines.length && !blank(lines[i]!) && (i === from || !startsBlock(lines[i]!))) text.push(lines[i++]!.trim())
    stack = []
    add(block("paragraph", {}, parseInline(text.join("\n"))), from, i)
  }

  const trailing = end === -1 ? body : lines.slice(end).map((l) => `\n${l}`).join("")
  return { blocks, origins, trailing }
}

/** Whether a line starts a block of its own (so it can't continue a paragraph or an item). */
function startsBlock(line: string) {
  return [FENCE, IMAGE, RULE, HEADING, BULLET, NUMBERED, QUOTE].some((re) => re.test(line))
}

// ---------------------------------------------------------------- remember

/** A block's look apart from its children: what tells whether it was edited. */
export function fingerprint(block: NoteBlock): string {
  return JSON.stringify([block.type, block.props, block.content ?? null])
}

/** Notes how each block looked when the note opened (pass the editor's own document). */
export function remember(parsed: Parsed, document: NoteBlock[], body: string): Memory {
  const prints = new Map<string, string>()
  const walk = (list: NoteBlock[]) => {
    for (const b of list) {
      if (parsed.origins.has(b.id)) prints.set(b.id, fingerprint(b))
      walk(b.children ?? [])
    }
  }
  walk(document)
  return { origins: parsed.origins, prints, trailing: parsed.trailing, body }
}

// ---------------------------------------------------------------- serialize

type Emitted = { id: string; type: string; text: string }

/** The blocks back to Markdown, every untouched block as its original lines. */
export function blocksToMarkdown(document: NoteBlock[], memory?: Memory): string {
  const emitted: Emitted[] = []
  const present = new Set<string>()

  const walk = (list: NoteBlock[], parent: NoteBlock | null, indent: string) => {
    let number = 0
    for (const b of list) {
      present.add(b.id)
      const origin = memory?.origins.get(b.id)
      const start = Number(b.props?.start)
      number = b.type !== "numberedListItem" ? 0 : Number.isInteger(start) && start > 0 ? start : number + 1

      // Only list items hold children in the app's Markdown; anything else nested is written flat.
      const own = parent && LIST_TYPES.has(parent.type) ? indent : ""
      const untouched = origin !== undefined && memory!.prints.get(b.id) === fingerprint(b)
      let text: string | null
      if (untouched && origin.parent === (parent?.id ?? null)) text = origin.lines.join("\n")
      else if (untouched) text = reindent(origin.lines, own)
      else text = write(b, own, number, origin)

      if (text !== null) emitted.push({ id: b.id, type: b.type, text })
      const first = text?.split("\n")[0] ?? own
      walk(b.children ?? [], b, LIST_TYPES.has(b.type) ? childIndent(first) : own)
    }
  }
  walk(document, null, "")

  if (!emitted.length) return memory && memory.origins.size === 0 ? memory.body : ""

  let out = ""
  emitted.forEach((block, n) => {
    const before = emitted[n - 1]
    const gap = memory && originalGap(memory, block.id, before?.id ?? null, present)
    if (gap !== undefined && gap !== null) out += gap
    else if (before) out += LIST_TYPES.has(before.type) && LIST_TYPES.has(block.type) ? "\n" : "\n\n"
    out += block.text
  })
  // A body that had blocks keeps its ending (a final newline); a blank one starts over.
  return out + (memory?.origins.size ? memory.trailing : "")
}

/**
 * The blank lines a block had after `prev` in the body as loaded: its own when
 * it still follows that block, or, when the blocks between them were deleted,
 * the gap the first of those had. Null when they weren't neighbours.
 */
function originalGap(memory: Memory, id: string, prev: string | null, present: Set<string>): string | null {
  let origin = memory.origins.get(id)
  let gap = origin?.before
  while (origin) {
    if (origin.prev === prev) return gap!
    if (origin.prev === null || present.has(origin.prev)) return null
    origin = memory.origins.get(origin.prev)
    gap = origin?.before
  }
  return null
}

/** A block's lines moved to another indent (it's nested deeper or shallower now). */
function reindent(lines: string[], to: string) {
  const from = indentOf(lines[0]!)
  return lines.map((l) => (l.startsWith(from) ? to + l.slice(from.length) : to + l.trimStart())).join("\n")
}

/** Where a list item's children go: under its text ("- [ ] x" → two spaces). */
function childIndent(line: string) {
  const indent = indentOf(line)
  const m = /^\s*([-*+]|\d{1,9}[.)])\s/.exec(line)
  return indent + " ".repeat(m ? m[0].length - indent.length : 2)
}

/** A new or edited block as Markdown; null for one with nothing to write (an empty paragraph). */
function write(b: NoteBlock, indent: string, number: number, origin?: Origin): string | null {
  const text = inlineToMarkdown(b.content)
  switch (b.type) {
    case "paragraph":
      // Empty paragraphs are the editor's spacing, not text.
      if (!text.trim()) return null
      return indent ? text.replace(/^|\n/g, (s) => `${s}${indent}`) : text
    case "heading": {
      const level = Math.min(3, Math.max(1, Number(b.props?.level) || 1))
      return `${indent}${"#".repeat(level)} ${text}`
    }
    case "bulletListItem":
    case "checkListItem": {
      // A bullet keeps its own marker ("*", "+") when it's rewritten.
      const marker = origin?.marker && /^[-*+]$/.test(origin.marker) ? origin.marker : "-"
      const head = `${indent}${marker} ${b.type === "checkListItem" ? (b.props?.checked ? "[x]" : "[ ]") : ""}`
      if (!text) return head
      const lead = b.type === "checkListItem" ? `${head} ` : head
      return lead + text.replace(/\n/g, `\n${childIndent(lead)}`)
    }
    case "numberedListItem": {
      const lead = `${indent}${number}${origin?.marker?.endsWith(")") ? ")" : "."} `
      return lead + text.replace(/\n/g, `\n${childIndent(lead)}`)
    }
    case "quote":
      return text
        .split("\n")
        .map((l) => `${indent}${l ? `> ${l}` : ">"}`)
        .join("\n")
    case "codeBlock": {
      const language = typeof b.props?.language === "string" && b.props.language !== "text" ? b.props.language : ""
      return [`\`\`\`${language}`, ...inlineText(b.content).split("\n"), "```"].map((l) => (l ? indent + l : l)).join("\n")
    }
    case "divider":
      return `${indent}---`
    case "image": {
      const url = typeof b.props?.url === "string" ? b.props.url : ""
      // An image block still waiting for its picture.
      if (!url) return null
      const alt = String(b.props?.caption ?? "").replace(/[[\]\n]/g, " ").trim()
      return `${indent}![${alt}](${url.replace(/\s/g, "%20").replace(/\)/g, "%29")})`
    }
    default:
      // A type with no Markdown of its own: its text, as is.
      return text || null
  }
}
