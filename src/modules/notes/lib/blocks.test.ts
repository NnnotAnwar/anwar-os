import { BlockNoteEditor } from "@blocknote/core"
import { describe, expect, it } from "vitest"
import { blocksToMarkdown, inlineToMarkdown, markdownToBlocks, parseInline, remember, type NoteBlock } from "./blocks"
import { findTasks, toggleTask } from "./checklist"
import { noteSchema } from "./editor-schema"

/** Loads a body the way the note editor does: parsed, handed to a real (headless) editor, remembered. */
function open(body: string) {
  let n = 0
  const parsed = markdownToBlocks(body, () => `b${n++}`)
  const editor = BlockNoteEditor.create({
    schema: noteSchema,
    initialContent: parsed.blocks.length ? (parsed.blocks as never) : undefined,
  })
  const memory = remember(parsed, editor.document as NoteBlock[], body)
  const save = () => blocksToMarkdown(editor.document as NoteBlock[], memory)
  const find = (text: string) => {
    const all: NoteBlock[] = []
    const walk = (list: NoteBlock[]) => list.forEach((b) => (all.push(b), walk(b.children)))
    walk(editor.document as NoteBlock[])
    const hit = all.find((b) => JSON.stringify(b.content ?? "").includes(text))
    if (!hit) throw new Error(`no block with ${text}`)
    return hit
  }
  return { editor, save, find }
}

// Real note bodies, the shapes the textarea editor produced over the years.
const bodies: Record<string, string> = {
  closing: "- [ ] Lights off\n- [x] Coffee machine cleaned\n- [ ] Till counted\n- [ ] Door locked",
  shopping: "Купить:\n- [ ] молоко\n- [ ] хлеб\n\nПотом позвонить маме",
  lineBreaks: "First line\nsecond line right under it\n\nA new paragraph\n",
  nested: "- Work\n  - Write report\n    - Intro\n  - Email Pat\n- Home\n\t- Tabs nested too\n1. One\n2. Two\n   1. Two point one\n3. Three",
  mixed:
    "# Trip\n\nSome **bold**, *star italic*, _underscore italic_ and `code`, a [link](https://example.com) and https://bare.example.com/a_b_c.\n\n> A quote\n> over two lines\n\n```ts\nconst x = 1\n\n// blank line inside\n```\n\n---\n\n![A screenshot](https://example.com/shot.png)\n\n### Small heading\nText right under it",
  oddSpacing: "\n\nStarts after blank lines\n\n\n\nThree blank lines above\n   \nA line of spaces above\n\n\n",
  literal:
    "Tables stay text:\n| a | b |\n|---|---|\n| 1 | 2 |\n\n#### Four hashes is text\n<div>html</div>\n2 * 3 * 4 = 24\n+ plus bullet\n* star bullet\n1) paren numbered\n7. starts at seven",
  continuation: "- An item that wraps\n  onto a second line\n- Next item\n\nAfter",
  unclosedFence: "Before\n\n```\ncode with no end",
  emptyItems: "- [ ] \n- [ ]\n- \n\nText",
  crlfLike: "Trailing spaces stay   \nand so do tabs\t\n",
  // Code inside other marks: the editor rejects code with any other mark, and
  // this shape once kept a whole note from opening.
  codeInMarks: "- **`lb_try_duration` hides the restart.** Then\n\n_see `deploy.sh <commit>` here_ and [**`x`**](https://x.y)",
}

describe("markdown ⇄ blocks", () => {
  for (const [name, body] of Object.entries(bodies)) {
    it(`round-trips the ${name} note byte for byte`, () => {
      expect(open(body).save()).toBe(body)
    })
  }

  it("round-trips an empty note and one of only whitespace", () => {
    expect(open("").save()).toBe("")
    expect(open("\n\n").save()).toBe("\n\n")
  })

  it("parses the dialect into the right blocks", () => {
    const { editor } = open(bodies.mixed!)
    expect(editor.document.map((b) => b.type)).toEqual([
      "heading",
      "paragraph",
      "quote",
      "codeBlock",
      "divider",
      "image",
      "heading",
      "paragraph",
    ])
    const nested = open(bodies.nested!).editor.document
    expect(nested.map((b) => b.type)).toEqual(["bulletListItem", "bulletListItem", "numberedListItem", "numberedListItem", "numberedListItem"])
    expect(nested[0]!.children.map((b) => b.children.length)).toEqual([1, 0])
    expect(nested[3]!.children[0]!.type).toBe("numberedListItem")
    const closing = open(bodies.closing!).editor.document
    expect(closing.map((b) => [b.type, (b.props as { checked?: boolean }).checked])).toEqual([
      ["checkListItem", false],
      ["checkListItem", true],
      ["checkListItem", false],
      ["checkListItem", false],
    ])
  })

  it("ticking a box changes only that line, like Today and osbot do", () => {
    const note = open(bodies.shopping!)
    note.editor.updateBlock(note.find("хлеб").id, { props: { checked: true } })
    const saved = note.save()
    expect(saved).toBe(toggleTask(bodies.shopping!, 2))
    // osbot's line numbers still point at the same items.
    expect(findTasks(saved).map((t) => t.line)).toEqual(findTasks(bodies.shopping!).map((t) => t.line))
  })

  it("editing one block rewrites only that block", () => {
    const note = open(bodies.literal!)
    note.editor.updateBlock(note.find("plus bullet").id, { content: "plus bullet, edited" })
    expect(note.save()).toBe(bodies.literal!.replace("+ plus bullet", "+ plus bullet, edited"))

    const nested = open(bodies.nested!)
    nested.editor.updateBlock(nested.find("Intro").id, { content: "Intro done" })
    expect(nested.save()).toBe(bodies.nested!.replace("Intro", "Intro done"))
  })

  it("keeps a numbered item's number and delimiter when it's edited", () => {
    const note = open("7) seven\n8) eight")
    note.editor.updateBlock(note.find("eight").id, { content: "eight!" })
    expect(note.save()).toBe("7) seven\n8) eight!")
  })

  it("writes new blocks in the app's dialect", () => {
    const note = open("Intro")
    const intro = note.editor.document[0]!
    note.editor.insertBlocks(
      [
        { type: "heading", props: { level: 2 }, content: "Plan" },
        { type: "checkListItem", content: "first" },
        { type: "checkListItem", props: { checked: true }, content: "second", children: [{ type: "bulletListItem", content: "detail" }] },
        { type: "numberedListItem", content: "one" },
        { type: "numberedListItem", content: "two" },
        { type: "quote", content: "Said once" },
        { type: "codeBlock", props: { language: "sh" }, content: "pnpm test" },
        { type: "divider" },
        { type: "image", props: { url: "https://example.com/a b.png", caption: "Shot" } },
        { type: "paragraph", content: "" },
        { type: "paragraph", content: [{ type: "text", text: "bold", styles: { bold: true } }, { type: "text", text: " end", styles: {} }] },
      ],
      intro,
      "after",
    )
    expect(note.save()).toBe(
      [
        "Intro",
        "",
        "## Plan",
        "",
        "- [ ] first",
        "- [x] second",
        "  - detail",
        "1. one",
        "2. two",
        "",
        "> Said once",
        "",
        "```sh\npnpm test\n```",
        "",
        "---",
        "",
        "![Shot](https://example.com/a%20b.png)",
        "",
        "**bold** end",
      ].join("\n"),
    )
  })

  it("moving a block keeps its lines and writes fresh gaps around it", () => {
    const note = open("- [ ] a\n- [ ] b\n- [ ] c")
    const [a, , c] = note.editor.document
    // Move c before a by removing and re-inserting it (what a drag does).
    note.editor.removeBlocks([c!.id])
    note.editor.insertBlocks([c! as never], a!.id, "before")
    expect(note.save()).toBe("- [ ] c\n- [ ] a\n- [ ] b")
  })

  it("nesting an item indents its line under the new parent", () => {
    const note = open("- one\n- two")
    const [one, two] = note.editor.document
    note.editor.removeBlocks([two!.id])
    note.editor.updateBlock(one!.id, { children: [two as never] })
    expect(note.save()).toBe("- one\n  - two")
  })

  it("deleting a block drops its lines and nothing else", () => {
    const note = open(bodies.shopping!)
    note.editor.removeBlocks([note.find("молоко").id])
    expect(note.save()).toBe("Купить:\n- [ ] хлеб\n\nПотом позвонить маме")
  })
})

describe("inline marks", () => {
  const round = (text: string) => inlineToMarkdown(parseInline(text))

  it("reads the renderer's marks", () => {
    expect(parseInline("a **b** *c* _d_ `e` [f](https://x.y)")).toEqual([
      { type: "text", text: "a ", styles: {} },
      { type: "text", text: "b", styles: { bold: true } },
      { type: "text", text: " ", styles: {} },
      { type: "text", text: "c", styles: { italic: true } },
      { type: "text", text: " ", styles: {} },
      { type: "text", text: "d", styles: { italic: true } },
      { type: "text", text: " ", styles: {} },
      { type: "text", text: "e", styles: { code: true } },
      { type: "text", text: " ", styles: {} },
      { type: "link", href: "https://x.y", content: [{ type: "text", text: "f", styles: {} }] },
    ])
  })

  it("gives code inside bold or italic only the code mark", () => {
    expect(parseInline("**`a` b**")).toEqual([
      { type: "text", text: "a", styles: { code: true } },
      { type: "text", text: " b", styles: { bold: true } },
    ])
    expect(parseInline("_`a`_")).toEqual([{ type: "text", text: "a", styles: { code: true } }])
  })

  it("keeps code in a link as plain link text", () => {
    expect(parseInline("[`a` b](https://x.y)")).toEqual([
      {
        type: "link",
        href: "https://x.y",
        content: [
          { type: "text", text: "a", styles: {} },
          { type: "text", text: " b", styles: {} },
        ],
      },
    ])
  })

  it("leaves what the renderer doesn't style as text", () => {
    for (const text of ["2 * 3 * 4", "snake_case_name", "https://x.com/_a_", "![img](https://x.y/i.png) inline", "~~strike~~"]) {
      expect(round(text)).toBe(text)
    }
  })

  it("writes marks the renderer reads back", () => {
    const write = (nodes: object[]) => inlineToMarkdown(nodes)
    expect(write([{ type: "text", text: "a ", styles: { bold: true } }, { type: "text", text: "b", styles: { bold: true, italic: true } }])).toBe(
      "**a _b_**",
    )
    expect(write([{ type: "text", text: "word", styles: {} }, { type: "text", text: "ish", styles: { italic: true } }])).toBe("word*ish*")
    expect(write([{ type: "text", text: "one\ntwo", styles: { bold: true } }])).toBe("**one**\n**two**")
    expect(write([{ type: "text", text: " spaced ", styles: { italic: true } }, { type: "text", text: "x", styles: {} }])).toBe(" _spaced_ x")
    expect(write([{ type: "link", href: "https://a.b", content: [{ type: "text", text: "https://a.b", styles: {} }] }])).toBe("https://a.b")
  })
})

describe("any body survives being opened and saved", () => {
  // Bodies made of every kind of line in random order, blank lines and indents included.
  const pieces = [
    "",
    "",
    "   ",
    "plain text",
    "  indented text",
    "- [ ] task",
    "- [x] done task",
    "  - [ ] nested task",
    "* star",
    "    - deep",
    "\t- tabbed",
    "1. first",
    "2) second",
    "# H1",
    "## H2 **b**",
    "#### h4 as text",
    "> quote",
    ">",
    "```",
    "```js",
    "---",
    "***",
    "![alt](https://x.y/i.png)",
    "![a](https://x.y/1.png) ![b](https://x.y/2.png)",
    "**bold** _it_ `code` [l](https://x.y)",
    "trailing space ",
    "- ",
    "-",
    "+ plus",
    "| t | a |",
  ]
  const kinds = [...new Set(pieces)]

  // Every kind of line right before every other kind (and itself): a de Bruijn
  // sequence over the kinds holds each ordered pair exactly once; it's cut into
  // bodies of 12 lines that overlap by one, so no pair falls between two bodies.
  function deBruijnPairs(k: number) {
    const a = [0, 0, 0]
    const out: number[] = []
    const step = (t: number, p: number) => {
      if (t > 2) {
        if (2 % p === 0) out.push(...a.slice(1, p + 1))
        return
      }
      a[t] = a[t - p]!
      step(t + 1, p)
      for (let j = a[t - p]! + 1; j < k; j++) {
        a[t] = j
        step(t + 1, t)
      }
    }
    step(1, 1)
    return [...out, out[0]!] // linear: the pair that wraps around
  }
  const sequence = deBruijnPairs(kinds.length).map((i) => kinds[i]!)
  const pairBodies: string[] = []
  for (let start = 0; start < sequence.length - 1; start += 11) pairBodies.push(sequence.slice(start, start + 12).join("\n"))

  // Longer stretches in a fixed pseudo-random order (seeded, so every run checks
  // the same bodies), for what reaches past the next line: fences, lists, quotes.
  let seed = 7
  const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
  const randomBodies = Array.from({ length: 40 }, () => {
    const length = 1 + Math.floor(random() * 20)
    return Array.from({ length }, () => pieces[Math.floor(random() * pieces.length)]).join("\n")
  })

  it("covers every ordered pair of line kinds", () => {
    const seen = new Set<string>()
    for (const body of pairBodies) {
      const lines = body.split("\n")
      for (let i = 1; i < lines.length; i++) seen.add(JSON.stringify([lines[i - 1], lines[i]]))
    }
    expect(seen.size).toBe(kinds.length ** 2)
  })

  // One body per test, each with a real editor: a few ms apiece, so no test
  // runs long however busy the machine is.
  const cases = [
    ...kinds.map((body, i) => [`a lone line kind ${i}`, body] as const),
    ...pairBodies.map((body, i) => [`line pairs ${i + 1}/${pairBodies.length}`, body] as const),
    ...randomBodies.map((body, i) => [`a random body ${i + 1}/${randomBodies.length}`, body] as const),
  ]
  it.each(cases)("%s", (_, body) => {
    expect(open(body).save(), JSON.stringify(body)).toBe(body)
  })
})
