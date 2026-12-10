// A small, forgiving LaTeX reader for résumés: enough TeX to get the words out
// of the common templates (Jake's résumé, moderncv, Awesome-CV and the
// article-class files people hand-roll), never enough to typeset anything.
// Unknown commands disappear and leave their arguments as plain text, so the
// CV never shows raw LaTeX.

export type Node =
  | { t: "text"; v: string }
  | { t: "cmd"; name: string; opt: string[]; args: Node[][]; raw?: string[] }
  | { t: "group"; c: Node[] }
  | { t: "env"; name: string; c: Node[] }
  | { t: "math"; c: Node[] }
  | { t: "par" }
  /** An unescaped & (a table cell boundary). */
  | { t: "cell" }

export type Macro = { arity: number; defaultOpt: string | null; body: string }

/** Résumé commands read by meaning, not expanded, even when the file defines them. */
export const SEMANTIC = new Set([
  "resumeSubheading",
  "resumeSubSubheading",
  "resumeProjectHeading",
  "resumeItem",
  "resumeSubItem",
  "cventry",
  "cvitem",
  "cvitemwithcomment",
  "cvdoubleitem",
  "cvlistitem",
  "cvlistdoubleitem",
  "cvlanguage",
  "cvcomputer",
  "cvskill",
  "cvhonor",
  "cvsection",
  "cvsubsection",
])

/** Up to this many brace groups are taken, as many as follow (templates disagree on arity). */
const GREEDY: Record<string, number> = {
  resumeSubheading: 4,
  resumeSubSubheading: 2,
  resumeProjectHeading: 2,
  resumeItem: 2,
  resumeSubItem: 2,
  cventry: 6,
  cvitem: 2,
  cvitemwithcomment: 3,
  cvdoubleitem: 4,
  cvlistitem: 1,
  cvlistdoubleitem: 2,
  cvlanguage: 3,
  cvcomputer: 4,
  cvskill: 2,
  cvhonor: 4,
  name: 2,
  address: 3,
  extrainfo: 1,
}

/** Commands with a fixed number of arguments. */
const ARITY: Record<string, number> = {
  textbf: 1, textit: 1, emph: 1, textsl: 1, textsc: 1, texttt: 1, textrm: 1, textsf: 1, textmd: 1, textup: 1,
  textnormal: 1, underline: 1, uline: 1, mbox: 1, hbox: 1, fbox: 1, text: 1, MakeUppercase: 1, MakeLowercase: 1,
  section: 1, subsection: 1, subsubsection: 1, paragraph: 1, cvsection: 1, cvsubsection: 1,
  href: 2, url: 1, textcolor: 2, colorbox: 2, color: 1, fontsize: 2, selectfont: 0,
  vspace: 1, hspace: 1, vskip: 0, setlength: 2, addtolength: 2, label: 1, ref: 1, footnote: 1,
  includegraphics: 1, input: 1, include: 1, usepackage: 1, documentclass: 1, pagestyle: 1, thispagestyle: 1,
  geometry: 1, hypersetup: 1, urlstyle: 1, titleformat: 5, titlespacing: 4, setlist: 1, fancyhead: 1, fancyfoot: 1,
  raisebox: 2, makebox: 1, parbox: 2, rule: 2, phantom: 1, hphantom: 1, vphantom: 1, faicon: 1, icon: 1,
  firstname: 1, familyname: 1, lastname: 1, title: 1, position: 1, phone: 1, mobile: 1, email: 1, homepage: 1,
  social: 1, github: 1, gitlab: 1, linkedin: 1, twitter: 1, quote: 1, photo: 1, moderncvstyle: 1, moderncvcolor: 1,
  setmainfont: 1, setsansfont: 1, newgeometry: 1, author: 1, date: 1, pdfgentounicode: 0, renewcommand: 0,
}

/** Commands whose arguments are URLs or settings: read raw, never as text. */
const RAW = new Set(["url", "href", "includegraphics", "input", "include", "usepackage", "documentclass", "label", "ref", "color", "setlength", "addtolength", "vspace", "hspace", "geometry", "hypersetup", "urlstyle", "fontsize", "titleformat", "titlespacing", "setlist", "photo", "moderncvstyle", "moderncvcolor", "setmainfont", "setsansfont", "newgeometry", "pagestyle", "thispagestyle", "rule", "raisebox", "parbox", "makebox"])
/** For these only the listed argument positions are raw. */
const RAW_AT: Record<string, number[]> = { href: [0], textcolor: [0], colorbox: [0], raisebox: [0], parbox: [0] }

/** Environments and how many brace arguments they open with (dropped). */
const ENV_ARGS: Record<string, number> = { tabular: 1, "tabular*": 2, tabularx: 2, minipage: 1, multicols: 1, "multicols*": 1, wrapfigure: 2, adjustbox: 1, tcolorbox: 0, cvskills: 0 }

const ACCENTS: Record<string, string> = {
  "'": "́", "`": "̀", "^": "̂", '"': "̈", "~": "̃", "=": "̄", ".": "̇",
  u: "̆", v: "̌", H: "̋", c: "̧", d: "̣", b: "̱", r: "̊", k: "̨", t: "͡",
}

const isLetter = (ch: string | undefined) => !!ch && /[A-Za-z@]/.test(ch)

/** Drops % comments (an escaped \% stays). */
export function stripComments(src: string) {
  return src
    .split("\n")
    .map((line) => {
      for (let i = 0; i < line.length; i++) {
        if (line[i] !== "%") continue
        let slashes = 0
        for (let j = i - 1; j >= 0 && line[j] === "\\"; j--) slashes++
        if (slashes % 2 === 0) return line.slice(0, i)
      }
      return line
    })
    .join("\n")
}

/** Reads a balanced {…} or […] starting at `pos` (which must be the opener). */
export function readBalanced(src: string, pos: number, open = "{", close = "}"): { text: string; end: number } | null {
  if (src[pos] !== open) return null
  let depth = 0
  for (let i = pos; i < src.length; i++) {
    const ch = src[i]
    if (ch === "\\") {
      i++
      continue
    }
    if (ch === open) depth++
    else if (ch === close) {
      depth--
      if (depth === 0) return { text: src.slice(pos + 1, i), end: i + 1 }
    }
  }
  return { text: src.slice(pos + 1), end: src.length }
}

function skipSpace(src: string, pos: number, newlines = true) {
  while (pos < src.length) {
    const ch = src[pos]!
    if (ch === " " || ch === "\t" || ch === "\r") pos++
    else if (ch === "\n" && newlines && !/^\n[ \t\r]*\n/.test(src.slice(pos, pos + 40))) pos++
    else break
  }
  return pos
}

/** Reads one macro argument: a brace group, or a single token. */
function readArgText(src: string, pos: number): { text: string; end: number } | null {
  pos = skipSpace(src, pos)
  if (src[pos] === "{") return readBalanced(src, pos)
  if (src[pos] === "\\") {
    let end = pos + 1
    if (isLetter(src[end])) while (isLetter(src[end])) end++
    else end++
    return { text: src.slice(pos, end), end }
  }
  if (pos < src.length && src[pos] !== "}") return { text: src[pos]!, end: pos + 1 }
  return null
}

/**
 * Finds \newcommand / \renewcommand / \providecommand / \def definitions.
 * Returns the macros and the source with the definitions taken out.
 */
export function collectMacros(src: string): { macros: Map<string, Macro>; rest: string } {
  const macros = new Map<string, Macro>()
  let rest = ""
  let pos = 0
  const re = /\\(newcommand|renewcommand|providecommand|DeclareRobustCommand|def)\b\*?/g
  for (let m = re.exec(src); m; m = re.exec(src)) {
    rest += src.slice(pos, m.index)
    let p = skipSpace(src, m.index + m[0].length)
    let name = ""
    if (src[p] === "{") {
      const r = readBalanced(src, p)!
      name = r.text.trim().replace(/^\\/, "")
      p = r.end
    } else if (src[p] === "\\") {
      let e = p + 1
      while (isLetter(src[e])) e++
      name = src.slice(p + 1, e)
      p = e
    }
    let arity = 0
    let defaultOpt: string | null = null
    if (m[1] === "def") {
      const params = /^(#\d)+/.exec(src.slice(p))
      if (params) {
        arity = params[0].length / 2
        p += params[0].length
      }
    } else {
      p = skipSpace(src, p)
      const n = readBalanced(src, p, "[", "]")
      if (n) {
        arity = Number.parseInt(n.text, 10) || 0
        p = skipSpace(src, n.end)
        const d = readBalanced(src, p, "[", "]")
        if (d) {
          defaultOpt = d.text
          p = d.end
        }
      }
    }
    p = skipSpace(src, p)
    const body = readBalanced(src, p)
    if (name && body) {
      macros.set(name, { arity, defaultOpt, body: body.text })
      pos = body.end
    } else {
      pos = m.index + m[0].length
    }
    re.lastIndex = pos
  }
  rest += src.slice(pos)
  return { macros, rest }
}

/** Expands the file's own macros (except the résumé ones read by meaning), textually. */
export function expandMacros(src: string, macros: Map<string, Macro>, limit = 5000): string {
  const names = [...macros.keys()].filter((n) => !SEMANTIC.has(n) && /^[A-Za-z@]+$/.test(n))
  if (names.length === 0) return src
  const re = new RegExp(`\\\\(${names.sort((a, b) => b.length - a.length).join("|")})(?![A-Za-z@])`, "g")
  let out = src
  let count = 0
  re.lastIndex = 0
  for (let m = re.exec(out); m && count < limit; m = re.exec(out)) {
    // An escaped backslash before the match ("\\resumeItem") is a line break, not this macro.
    let slashes = 0
    for (let j = m.index - 1; j >= 0 && out[j] === "\\"; j--) slashes++
    if (slashes % 2 === 1) continue
    const macro = macros.get(m[1]!)!
    let p = m.index + m[0].length
    const args: string[] = []
    let ok = true
    for (let i = 0; i < macro.arity; i++) {
      if (i === 0 && macro.defaultOpt !== null) {
        const q = skipSpace(out, p)
        const opt = readBalanced(out, q, "[", "]")
        if (opt) {
          args.push(opt.text)
          p = opt.end
        } else args.push(macro.defaultOpt)
        continue
      }
      const a = readArgText(out, p)
      if (!a) {
        ok = false
        break
      }
      args.push(a.text)
      p = a.end
    }
    if (!ok) continue
    const body = macro.body.replace(/##|#(\d)/g, (s, d: string | undefined) => (d ? (args[Number(d) - 1] ?? "") : "#"))
    // A trailing space keeps "\macro word" from gluing the next word on.
    out = out.slice(0, m.index) + body + (macro.arity === 0 ? " " : "") + out.slice(p)
    re.lastIndex = m.index
    count++
  }
  return out
}

/** Parses LaTeX into a node tree. Never throws: odd input degrades to text. */
export function parseLatex(src: string, macros: Map<string, Macro> = new Map()): Node[] {
  let pos = 0

  function arityOf(name: string): { n: number; greedy: boolean } {
    const own = macros.get(name)
    if (own && SEMANTIC.has(name)) return { n: own.arity, greedy: false }
    if (name in GREEDY) return { n: GREEDY[name]!, greedy: true }
    if (name in ARITY) return { n: ARITY[name]!, greedy: false }
    return { n: 0, greedy: false }
  }

  function readCommandName(): string {
    // pos is just past the backslash
    const ch = src[pos]
    if (isLetter(ch)) {
      const start = pos
      while (isLetter(src[pos])) pos++
      let name = src.slice(start, pos)
      if (src[pos] === "*") {
        name += "*"
        pos++
      }
      return name
    }
    if (ch === undefined) return ""
    pos++
    return ch
  }

  function accentArg(): string {
    const p = skipSpace(src, pos, false)
    if (src[p] === "{") {
      const r = readBalanced(src, p)!
      pos = r.end
      return renderAccentBase(parseLatex(r.text, macros))
    }
    if (src[p] === "\\") {
      pos = p + 1
      const name = readCommandName()
      return name === "i" ? "i" : name === "j" ? "j" : (SYMBOLS[name] ?? "")
    }
    if (p < src.length) {
      pos = p + 1
      return src[p]!
    }
    return ""
  }

  function command(): Node | Node[] | "end" | null {
    pos++ // the backslash
    const raw = readCommandName()
    if (!raw) return null
    // Accents: \'e, \v{c}, \"{u}, \c c …
    if (raw in ACCENTS && (raw.length === 1)) {
      const base = accentArg()
      if (!base) return { t: "text", v: "" }
      return { t: "text", v: (base[0]! + ACCENTS[raw]! + base.slice(1)).normalize("NFC") }
    }
    if (raw === "\\") {
      if (src[pos] === "*") pos++
      const opt = readBalanced(src, skipSpace(src, pos, false), "[", "]")
      if (opt) pos = opt.end
      return { t: "cmd", name: "\\", opt: [], args: [] }
    }
    if (!isLetter(raw[0])) return { t: "cmd", name: raw, opt: [], args: [] }
    if (raw === "begin") {
      const envName = readBalanced(src, skipSpace(src, pos))
      if (!envName) return null
      pos = envName.end
      const name = envName.text.trim()
      // Optional and required opening arguments (column specs, widths) carry no text.
      for (;;) {
        const p = skipSpace(src, pos, false)
        const opt = readBalanced(src, p, "[", "]")
        if (!opt) break
        pos = opt.end
      }
      for (let i = 0; i < (ENV_ARGS[name] ?? 0); i++) {
        const a = readBalanced(src, skipSpace(src, pos))
        if (!a) break
        pos = a.end
        const opt = readBalanced(src, skipSpace(src, pos, false), "[", "]")
        if (opt) pos = opt.end
      }
      if (name === "verbatim" || name === "comment" || name === "lstlisting") {
        const close = src.indexOf(`\\end{${name}}`, pos)
        const text = src.slice(pos, close < 0 ? src.length : close)
        pos = close < 0 ? src.length : close + `\\end{${name}}`.length
        return name === "comment" ? null : { t: "text", v: text }
      }
      return { t: "env", name, c: seq("env") }
    }
    if (raw === "end") {
      const envName = readBalanced(src, skipSpace(src, pos))
      if (envName) pos = envName.end
      return "end"
    }
    if (raw === "newcommand" || raw === "renewcommand" || raw === "providecommand" || raw === "def") {
      // collectMacros() took the definitions out before parsing; a leftover is malformed.
      return null
    }

    const name = raw.replace(/\*$/, "")
    const { n, greedy } = arityOf(name)
    const node: Node = { t: "cmd", name, opt: [], args: [], raw: [] }
    // \item[label], \phone[mobile]{…}, \section*[short]{…}
    // Unknown commands take an optional argument only when it follows at once: \foo[x]{…}
    if (n > 0 || name === "item" || name === "social" || name === "phone" || src[pos] === "[") {
      const p = skipSpace(src, pos, false)
      const opt = readBalanced(src, p, "[", "]")
      if (opt) {
        node.opt.push(opt.text)
        pos = opt.end
      }
    }
    for (let i = 0; i < n; i++) {
      const p = skipSpace(src, pos)
      if (src[p] !== "{") {
        if (greedy) break
        // A single-token argument: \textbf x
        const a = readArgText(src, pos)
        if (!a) break
        pos = a.end
        node.args.push(parseLatex(a.text, macros))
        node.raw!.push(a.text)
        continue
      }
      const r = readBalanced(src, p)!
      pos = r.end
      const rawArg = RAW.has(name) && (!RAW_AT[name] || RAW_AT[name].includes(i))
      node.args.push(rawArg ? [] : parseLatex(r.text, macros))
      node.raw!.push(r.text)
      // moderncv/awesome commands may take an optional argument between groups
      if (greedy) {
        const opt = readBalanced(src, skipSpace(src, pos, false), "[", "]")
        if (opt && i < n - 1) pos = opt.end
      }
    }
    // TeX eats the spaces after a control word that took no argument: "\\ss e" is "ße".
    if (node.args.length === 0 && node.opt.length === 0) pos = skipSpace(src, pos, false)
    return node
  }

  function seq(mode: "top" | "group" | "env" | "math"): Node[] {
    const out: Node[] = []
    let text = ""
    const flush = () => {
      if (text) out.push({ t: "text", v: text })
      text = ""
    }
    while (pos < src.length) {
      const ch = src[pos]!
      if (ch === "\\") {
        flush()
        const node = command()
        if (node === "end") {
          if (mode === "env") return out
          continue // a stray \end
        }
        if (Array.isArray(node)) out.push(...node)
        else if (node) out.push(node)
        continue
      }
      if (ch === "{") {
        flush()
        pos++
        out.push({ t: "group", c: seq("group") })
        continue
      }
      if (ch === "}") {
        pos++
        if (mode === "group") {
          flush()
          return out
        }
        continue // unbalanced
      }
      if (ch === "$") {
        flush()
        if (mode === "math") {
          pos++
          if (src[pos] === "$") pos++
          return out
        }
        pos++
        if (src[pos] === "$") pos++
        out.push({ t: "math", c: seq("math") })
        continue
      }
      if (ch === "&") {
        flush()
        pos++
        out.push({ t: "cell" })
        continue
      }
      if (ch === "\n" && /^\n[ \t\r]*\n/.test(src.slice(pos, pos + 40))) {
        flush()
        while (pos < src.length && /\s/.test(src[pos]!)) pos++
        out.push({ t: "par" })
        continue
      }
      text += ch
      pos++
    }
    flush()
    return out
  }

  return seq("top")
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

export const SYMBOLS: Record<string, string> = {
  "&": "&", "%": "%", $: "$", "#": "#", _: "_", "{": "{", "}": "}", " ": " ", ",": " ", ";": " ", ":": " ", "!": "",
  "-": "", "/": "", "@": "", "|": "‖",
  ldots: "…", dots: "…", textellipsis: "…", textendash: "–", textemdash: "—", textbar: "|", textbullet: "•",
  bullet: "•", cdot: "·", cdotp: "·", textperiodcentered: "·", textasciitilde: "~", textbackslash: "\\",
  textless: "<", textgreater: ">", textasciicircum: "^", textunderscore: "_", LaTeX: "LaTeX", TeX: "TeX", LaTeXe: "LaTeX2e",
  ss: "ß", o: "ø", O: "Ø", ae: "æ", AE: "Æ", oe: "œ", OE: "Œ", aa: "å", AA: "Å", l: "ł", L: "Ł", i: "ı", j: "ȷ",
  textquoteright: "’", textquoteleft: "‘", textquotedblleft: "“", textquotedblright: "”", guillemotleft: "«",
  guillemotright: "»", euro: "€", texteuro: "€", pounds: "£", textsterling: "£", copyright: "©", textcopyright: "©",
  textregistered: "®", texttrademark: "™", textdegree: "°", textpm: "±", pm: "±", times: "×", texttimes: "×",
  rightarrow: "→", to: "→", leftarrow: "←", Rightarrow: "⇒", textrightarrow: "→", sim: "~", approx: "≈", le: "≤",
  ge: "≥", leq: "≤", geq: "≥", neq: "≠", infty: "∞", circ: "∘", star: "★", ast: "*", vert: "|", mid: "|", lvert: "|",
  rvert: "|", diamond: "◇", textasteriskcentered: "*", S: "§", P: "¶", dag: "†", ddag: "‡",
  quad: " ", qquad: " ", enskip: " ", enspace: " ", thinspace: " ", hfill: " ", hfil: " ", space: " ", nobreakspace: " ",
  hspace: " ", "\\": "\n", newline: "\n", linebreak: "\n", par: "\n\n", break: "\n",
}

const BOLD = new Set(["textbf", "bf", "bfseries"])
const ITALIC = new Set(["textit", "emph", "textsl"])
const TRANSPARENT = new Set([
  "underline", "uline", "textsc", "texttt", "textrm", "textsf", "textmd", "textup", "textnormal", "mbox", "hbox",
  "fbox", "text", "cvsection", "section", "subsection", "subsubsection", "paragraph", "position",
  "title", "firstname", "familyname", "lastname", "quote", "extrainfo", "phantom",
])

export type RenderOptions = { markdown?: boolean }

function escapeMarkdown(s: string) {
  return s.replace(/([\\`*_[\]<])/g, "\\$1")
}

function textLigatures(v: string) {
  return v
    .replace(/---/g, "—")
    .replace(/--/g, "–")
    .replace(/``/g, "“")
    .replace(/''/g, "”")
    .replace(/~/g, " ")
    .replace(/[\r\n\t]+/g, " ")
}

function renderMath(nodes: Node[]): string {
  let out = ""
  for (const n of nodes) {
    if (n.t === "text") out += n.v.replace(/[\^_]/g, "").replace(/\s+/g, " ")
    else if (n.t === "group") out += renderMath(n.c)
    else if (n.t === "cmd") {
      if (n.name in SYMBOLS) out += SYMBOLS[n.name]
      else if (n.name === "mathrm" || n.name === "mathbf" || n.name === "text" || n.name === "mathit") out += n.args.map(renderMath).join("")
      else out += n.args.map(renderMath).join("")
    } else if (n.t === "math") out += renderMath(n.c)
  }
  return out.trim()
}

function renderAccentBase(nodes: Node[]) {
  return renderInline(nodes, {}).trim()
}

/** Renders nodes as one string. `markdown` keeps bold, italics and links as Markdown. */
export function renderInline(nodes: Node[], opts: RenderOptions = {}): string {
  let out = ""
  const wrap = (s: string, mark: string) => {
    const t = s.trim()
    if (!t) return s
    const lead = s.match(/^\s*/)![0]
    const trail = s.match(/\s*$/)![0]
    return `${lead}${mark}${t}${mark}${trail}`
  }
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]!
    if (n.t === "text") {
      const v = textLigatures(n.v)
      out += opts.markdown ? escapeMarkdown(v) : v
    } else if (n.t === "par") out += "\n\n"
    else if (n.t === "cell") out += " "
    else if (n.t === "math") out += renderMath(n.c)
    else if (n.t === "group") out += renderInline(n.c, opts)
    else if (n.t === "env") {
      if (/^(itemize|enumerate|description|compactitem|cvitems|highlights)$/.test(n.name)) {
        out += "\n" + renderList(n.c, opts) + "\n"
      } else out += renderInline(n.c, opts)
    } else if (n.t === "cmd") {
      const name = n.name
      if (opts.markdown && (name === "bfseries" || name === "bf")) {
        // the rest of this group is bold
        const rest = renderInline(nodes.slice(i + 1), opts)
        out += wrap(rest, "**")
        break
      }
      if (opts.markdown && (name === "itshape" || name === "it" || name === "em")) {
        const rest = renderInline(nodes.slice(i + 1), opts)
        out += wrap(rest, "*")
        break
      }
      if (BOLD.has(name) && n.args[0]) {
        const inner = renderInline(n.args[0], opts)
        out += opts.markdown ? wrap(inner, "**") : inner
      } else if (ITALIC.has(name) && n.args[0]) {
        const inner = renderInline(n.args[0], opts)
        out += opts.markdown ? wrap(inner, "*") : inner
      } else if (name === "MakeUppercase" && n.args[0]) out += renderInline(n.args[0], opts).toUpperCase()
      else if (name === "MakeLowercase" && n.args[0]) out += renderInline(n.args[0], opts).toLowerCase()
      else if (name === "footnote") out += ` (${renderInline(n.args[0] ?? [], opts).trim()})`
      else if (TRANSPARENT.has(name)) out += n.args.map((a) => renderInline(a, opts)).join(" ")
      else if (name === "href") {
        const url = cleanUrl(n.raw?.[0] ?? "")
        const label = renderInline(n.args[1] ?? [], opts).trim()
        out += opts.markdown && url ? `[${label || escapeMarkdown(url)}](${url})` : label || url
      } else if (name === "url") {
        const url = cleanUrl(n.raw?.[0] ?? "")
        out += opts.markdown ? `<${url}>` : url
      } else if (name === "textcolor" || name === "colorbox") out += renderInline(n.args[1] ?? [], opts)
      else if (name === "item") out += "\n"
      else if (name in SYMBOLS) out += opts.markdown && /[\\`*_[\]<]/.test(SYMBOLS[name]!) ? escapeMarkdown(SYMBOLS[name]!) : SYMBOLS[name]
      else if (name in ARITY && RAW.has(name)) {
        // settings: nothing to show
      } else if (n.args.length) {
        // unknown or résumé command in running text: its arguments, as words
        out += n.args.map((a) => renderInline(a, opts)).filter((s) => s.trim()).join(" ")
      }
      // anything else (declarations, icons, unknown zero-argument commands) shows nothing
    }
  }
  return out
}

function renderList(nodes: Node[], opts: RenderOptions): string {
  const items: Node[][] = []
  let current: Node[] | null = null
  for (const n of nodes) {
    if (n.t === "cmd" && n.name === "item") {
      current = []
      items.push(current)
      if (n.opt[0]) current.push({ t: "text", v: `${n.opt[0]} ` })
    } else if (current) current.push(n)
    else if (n.t === "cmd" && (n.name === "resumeItem" || n.name === "cvlistitem")) items.push(itemNodes(n))
  }
  return items
    .map((c) => clean(renderInline(c, opts)))
    .filter(Boolean)
    .map((t) => `- ${t.replace(/\n+/g, " ")}`)
    .join("\n")
}

/** \resumeItem{x} or \resumeItem{Title}{x} as item content. */
export function itemNodes(n: Extract<Node, { t: "cmd" }>): Node[] {
  if (n.args.length >= 2) return [{ t: "cmd", name: "textbf", opt: [], args: [n.args[0]!] }, { t: "text", v: ": " }, ...n.args[1]!]
  return n.args[0] ?? []
}

export function cleanUrl(raw: string) {
  return raw.replace(/\\([#%&_~$])/g, "$1").replace(/\s+/g, "").trim()
}

/** Collapses spaces, trims lines and drops empty lines at the ends. */
export function clean(s: string) {
  return s
    .normalize("NFC")
    .replace(/[ \t ]+/g, " ")
    .split("\n")
    .map((l) => l.trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/ ([,.;:!?)])/g, "$1")
    .replace(/\( /g, "(")
    .trim()
}

/** Plain text of nodes on one line. */
export function plain(nodes: Node[]) {
  return clean(renderInline(nodes)).replace(/\s*\n+\s*/g, " ")
}

/** Does any node (deeply) satisfy `test`? */
export function some(nodes: Node[], test: (n: Node) => boolean): boolean {
  for (const n of nodes) {
    if (test(n)) return true
    if (n.t === "group" || n.t === "env" || n.t === "math") {
      if (some(n.c, test)) return true
    } else if (n.t === "cmd") {
      for (const a of n.args) if (some(a, test)) return true
    }
  }
  return false
}
