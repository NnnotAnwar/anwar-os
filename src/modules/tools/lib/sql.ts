/**
 * SQL helpers for the formatter tool: the dialect list, a small tokenizer for
 * syntax highlighting, a minifier that only touches whitespace between tokens,
 * the saved settings, and a reader for sql-formatter's parse errors.
 *
 * The formatting itself is sql-formatter's job (loaded on demand); nothing
 * here depends on it, so these stay cheap to import and easy to test.
 */

export const SQL_DIALECTS = [
  { value: "postgresql", label: "PostgreSQL" },
  { value: "mysql", label: "MySQL" },
  { value: "mariadb", label: "MariaDB" },
  { value: "sqlite", label: "SQLite" },
  { value: "transactsql", label: "SQL Server (T-SQL)" },
  { value: "bigquery", label: "BigQuery" },
  { value: "snowflake", label: "Snowflake" },
  { value: "plsql", label: "Oracle PL/SQL" },
  { value: "redshift", label: "Amazon Redshift" },
  { value: "duckdb", label: "DuckDB" },
  { value: "clickhouse", label: "ClickHouse" },
  { value: "trino", label: "Trino / Presto" },
  { value: "spark", label: "Spark SQL" },
  { value: "hive", label: "Hive" },
  { value: "db2", label: "IBM Db2" },
  { value: "db2i", label: "IBM Db2 for i" },
  { value: "tidb", label: "TiDB" },
  { value: "singlestoredb", label: "SingleStore" },
  { value: "n1ql", label: "Couchbase N1QL" },
  { value: "sql", label: "Standard SQL" },
] as const

export type SqlDialect = (typeof SQL_DIALECTS)[number]["value"]

const DIALECT_VALUES = new Set<string>(SQL_DIALECTS.map((d) => d.value))
export const isSqlDialect = (value: unknown): value is SqlDialect => typeof value === "string" && DIALECT_VALUES.has(value)

/* ------------------------------------------------------------------ */
/* Tokenizer                                                           */
/* ------------------------------------------------------------------ */

export type SqlTokenType =
  | "whitespace"
  | "comment" // -- …, # … (MySQL family), /* … */
  | "string" // '…', "…" where a string, E'…', $$…$$, '''…'''
  | "quoted" // "identifier", `identifier`, [identifier]
  | "number"
  | "keyword"
  | "word" // identifiers, function names, @variables
  | "param" // $1, ?, :name
  | "punct" // operators and punctuation, one character each

export type SqlToken = { type: SqlTokenType; text: string }

type Lexical = {
  /** Backslash escapes inside '…' and "…" strings. */
  backslash: boolean
  /** $$…$$ and $tag$…$tag$ strings. */
  dollar: boolean
  /** # starts a line comment. */
  hashComment: boolean
  /** -- needs a space or line end after it to start a comment (MySQL). */
  dashNeedsSpace: boolean
  /** [identifier] quoting (SQL Server). */
  brackets: boolean
  /** /* comments nest (PostgreSQL). */
  nestedComments: boolean
  /** '''…''' and """…""" strings (BigQuery). */
  tripleQuotes: boolean
  /** "…" is a string, not an identifier. */
  doubleQuoteString: boolean
}

const MYSQL_FAMILY = new Set(["mysql", "mariadb", "tidb", "singlestoredb"])

export function lexicalRules(dialect: SqlDialect | undefined): Lexical {
  const d = dialect ?? "sql"
  const mysql = MYSQL_FAMILY.has(d)
  return {
    backslash: mysql || ["bigquery", "snowflake", "spark", "hive", "clickhouse", "n1ql"].includes(d),
    dollar: ["postgresql", "redshift", "duckdb", "snowflake"].includes(d),
    hashComment: mysql || d === "bigquery",
    dashNeedsSpace: mysql,
    brackets: d === "transactsql",
    nestedComments: d === "postgresql",
    tripleQuotes: d === "bigquery",
    doubleQuoteString: mysql || ["bigquery", "spark", "hive", "n1ql"].includes(d),
  }
}

/**
 * Common keywords and type names across dialects. Highlighting only, so a
 * miss just shows a word in plain colour.
 */
const KEYWORDS = new Set(
  `add after all alter analyze and any array as asc authorization autoincrement auto_increment begin between
  bigint binary bit blob boolean both by bytea call cascade case cast char character check clustered coalesce collate column
  comment commit constraint create cross cube current current_date current_time current_timestamp cursor database date
  datetime decimal declare default deferrable delete desc describe distinct do double drop each else elsif end enum
  escape except exception exec execute exists explain false fetch filter first float following for foreign from full
  function grant group grouping having identity if ilike immediate in index inner inout insert int integer intersect
  interval into is join json jsonb key language last lateral leading left like limit local loop materialized merge
  natural next no not nothing null nulls numeric of offset on only or order out outer over overwrite partition
  percent pivot preceding precision primary procedure qualify range real recursive references rename replace
  restrict return returning returns revoke right rollback rollup row rows savepoint schema select sequence serial
  set smallint some start table temp temporary text then ties time timestamp timestamptz tinyint to top trailing
  transaction trigger true truncate union unique unknown unnest unpivot update use uuid using vacuum values varchar
  variadic view when where while window with within without xml zone`.split(/\s+/),
)

const isSpace = (c: string) => c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\f" || c === "\v"
const isDigit = (c: string) => c >= "0" && c <= "9"
const isWordStart = (c: string) => /[A-Za-z_À-￿]/.test(c)
const isWordChar = (c: string) => /[\w$À-￿]/.test(c)

/** The end (exclusive) of a quoted run that opened at `start` with `quote`. Unclosed runs end at the input end. */
function scanQuoted(text: string, start: number, quote: string, backslash: boolean): number {
  let i = start + 1
  while (i < text.length) {
    const c = text[i]
    if (backslash && c === "\\") {
      i += 2
      continue
    }
    if (c === quote) {
      if (text[i + 1] === quote) {
        i += 2 // doubled quote: an escaped quote, still inside
        continue
      }
      return i + 1
    }
    i++
  }
  return text.length
}

function scanBlockComment(text: string, start: number, nested: boolean): number {
  let depth = 1
  let i = start + 2
  while (i < text.length) {
    if (text[i] === "*" && text[i + 1] === "/") {
      depth--
      i += 2
      if (depth === 0 || !nested) return i
      continue
    }
    if (nested && text[i] === "/" && text[i + 1] === "*") {
      depth++
      i += 2
      continue
    }
    i++
  }
  return text.length
}

const lineEnd = (text: string, start: number) => {
  const nl = text.indexOf("\n", start)
  return nl === -1 ? text.length : nl
}

const DOLLAR_TAG = /\$(?:[A-Za-z_À-￿][\wÀ-￿]*)?\$/y
const NUMBER = /(?:0[xX][0-9a-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/y

/**
 * Split SQL into tokens. Joining the texts gives back the input exactly, so
 * the highlighter and the minifier never lose a character.
 */
export function tokenizeSql(text: string, dialect?: SqlDialect): SqlToken[] {
  const rules = lexicalRules(dialect)
  const tokens: SqlToken[] = []
  let i = 0
  const push = (type: SqlTokenType, end: number) => {
    tokens.push({ type, text: text.slice(i, end) })
    i = end
  }

  while (i < text.length) {
    const c = text[i]
    const next = text[i + 1] ?? ""

    if (isSpace(c)) {
      let end = i + 1
      while (end < text.length && isSpace(text[end])) end++
      push("whitespace", end)
      continue
    }

    // Comments
    if (c === "-" && next === "-") {
      const after = text[i + 2]
      if (!rules.dashNeedsSpace || after === undefined || isSpace(after)) {
        push("comment", lineEnd(text, i))
        continue
      }
    }
    if (c === "#" && rules.hashComment) {
      push("comment", lineEnd(text, i))
      continue
    }
    if (c === "/" && next === "*") {
      push("comment", scanBlockComment(text, i, rules.nestedComments))
      continue
    }

    // Strings and quoted identifiers
    if (rules.tripleQuotes && (c === "'" || c === '"') && next === c && text[i + 2] === c) {
      const close = text.indexOf(c.repeat(3), i + 3)
      push("string", close === -1 ? text.length : close + 3)
      continue
    }
    if (c === "'") {
      // E'…' (PostgreSQL escape strings) take backslash escapes in any dialect.
      const prev = tokens.at(-1)
      const escapeString = prev?.type === "word" && /^[eE]$/.test(prev.text)
      push("string", scanQuoted(text, i, "'", rules.backslash || escapeString))
      continue
    }
    if (c === '"') {
      push(rules.doubleQuoteString ? "string" : "quoted", scanQuoted(text, i, '"', rules.backslash && rules.doubleQuoteString))
      continue
    }
    if (c === "`") {
      push("quoted", scanQuoted(text, i, "`", false))
      continue
    }
    if (c === "[" && rules.brackets) {
      push("quoted", scanQuoted(text, i, "]", false))
      continue
    }

    if (c === "$") {
      if (rules.dollar) {
        DOLLAR_TAG.lastIndex = i
        const tag = DOLLAR_TAG.exec(text)?.[0]
        // `$1$` isn't a tag: tags can't start with a digit. (A $ inside a
        // word, as in a$b, never gets here: words take $ along.)
        if (tag) {
          const close = text.indexOf(tag, i + tag.length)
          push("string", close === -1 ? text.length : close + tag.length)
          continue
        }
      }
      if (isDigit(next)) {
        let end = i + 1
        while (end < text.length && isDigit(text[end])) end++
        push("param", end)
        continue
      }
    }

    if (c === "?") {
      push("param", i + 1)
      continue
    }
    // :name, but not the :: cast operator
    if (c === ":" && next !== ":" && isWordStart(next) && text[i - 1] !== ":") {
      let end = i + 1
      while (end < text.length && isWordChar(text[end])) end++
      push("param", end)
      continue
    }

    if (isDigit(c) || (c === "." && isDigit(next))) {
      NUMBER.lastIndex = i
      const m = NUMBER.exec(text)
      if (m) {
        push("number", i + m[0].length)
        continue
      }
    }

    if (isWordStart(c) || c === "@" || (c === "#" && !rules.hashComment)) {
      let end = i + 1
      while (end < text.length && (isWordChar(text[end]) || (c === "@" && text[end] === "@"))) end++
      const word = text.slice(i, end)
      push(KEYWORDS.has(word.toLowerCase()) ? "keyword" : "word", end)
      continue
    }

    push("punct", i + 1)
  }
  return tokens
}

/* ------------------------------------------------------------------ */
/* Minifier                                                            */
/* ------------------------------------------------------------------ */

const NO_SPACE_AFTER = new Set(["(", ","])
const NO_SPACE_BEFORE = new Set([")", ",", ";"])

/**
 * Put the query on as few lines as possible. Only the whitespace between
 * tokens changes: strings, quoted names and comments are kept byte for byte,
 * and no two tokens are ever joined that weren't already touching.
 *
 * - A run of whitespace becomes one space, or nothing after ( and , or before ) , and ;
 * - After a line comment the line break stays (otherwise the rest would be commented out).
 * - After a ; that ended a line, the line break stays: one statement per line,
 *   so client commands like psql's \d or DELIMITER still work.
 * - Between two string literals on separate lines the break stays: PostgreSQL
 *   only joins 'a'\n'b' into one string across a line break.
 */
export function minifySql(text: string, dialect?: SqlDialect): string {
  const tokens = tokenizeSql(text, dialect)
  let out = ""
  for (let k = 0; k < tokens.length; k++) {
    const token = tokens[k]
    if (token.type !== "whitespace") {
      out += token.text
      continue
    }
    const prev = tokens[k - 1]
    const next = tokens[k + 1]
    if (!prev || !next) continue // leading and trailing whitespace go
    const hasBreak = /[\n\r]/.test(token.text)
    if (prev.type === "comment" && !prev.text.startsWith("/*")) {
      out += "\n"
    } else if (hasBreak && prev.text === ";") {
      out += "\n"
    } else if (hasBreak && prev.type === "string" && next.type === "string") {
      out += "\n"
    } else if (NO_SPACE_AFTER.has(prev.text) || NO_SPACE_BEFORE.has(next.text)) {
      // nothing
    } else {
      out += " "
    }
  }
  return out
}

/* ------------------------------------------------------------------ */
/* Errors                                                              */
/* ------------------------------------------------------------------ */

export type FormatError = { message: string; line?: number; column?: number }

/**
 * sql-formatter's errors carry a long grammar dump; keep the useful part.
 * Two shapes: `Parse error: Unexpected "…" at line 3 column 7.` from the lexer
 * and `Parse error at token: X at line 3 column 7` from the parser.
 */
export function readFormatError(raw: unknown): FormatError {
  const text = raw instanceof Error ? raw.message : String(raw)
  const position = /at line (\d+) column (\d+)/.exec(text)
  const line = position ? Number(position[1]) : undefined
  const column = position ? Number(position[2]) : undefined
  const where = line ? ` at line ${line}, column ${column}` : ""

  const unexpected = /Unexpected "([^"\n]*)" at line/.exec(text)
  if (unexpected) {
    const snippet = unexpected[1].split(/\s/)[0] || unexpected[1]
    return { message: `Can’t read “${snippet}”${where}.`, line, column }
  }
  const atToken = /Parse error at token: (.*?) at line/.exec(text)
  if (atToken) {
    const token = atToken[1]
    if (token === "«EOF»") return { message: `The query ends too early${where}. Something is left open.`, line, column }
    return { message: `Unexpected “${token}”${where}.`, line, column }
  }
  if (/Parse error: Invalid SQL/.test(text)) return { message: "This doesn’t look like valid SQL for this dialect." }
  const first = text.split("\n")[0].replace(/^Error:\s*/, "")
  return { message: first || "Couldn’t format this query.", line, column }
}

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

export type KeywordCase = "upper" | "lower" | "preserve"
export type IndentChoice = "2" | "4" | "tab"
export type LogicalNewline = "before" | "after"

export type SqlSettings = {
  dialect: SqlDialect
  keywordCase: KeywordCase
  indent: IndentChoice
  logicalOperatorNewline: LogicalNewline
  linesBetweenQueries: number
  wrap: boolean
}

export const SQL_DEFAULTS: SqlSettings = {
  dialect: "postgresql",
  keywordCase: "upper",
  indent: "2",
  logicalOperatorNewline: "before",
  linesBetweenQueries: 1,
  wrap: false,
}

const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(value as T) ? (value as T) : fallback

/** Saved settings (localStorage JSON) → settings; anything missing or odd falls back to the default. */
export function parseSqlSettings(raw: string | null): SqlSettings {
  let data: Record<string, unknown> = {}
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : null
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) data = parsed as Record<string, unknown>
  } catch {
    // ignore: defaults
  }
  const lines = data.linesBetweenQueries
  return {
    dialect: isSqlDialect(data.dialect) ? data.dialect : SQL_DEFAULTS.dialect,
    keywordCase: pick(data.keywordCase, ["upper", "lower", "preserve"], SQL_DEFAULTS.keywordCase),
    indent: pick(data.indent, ["2", "4", "tab"], SQL_DEFAULTS.indent),
    logicalOperatorNewline: pick(data.logicalOperatorNewline, ["before", "after"], SQL_DEFAULTS.logicalOperatorNewline),
    linesBetweenQueries:
      typeof lines === "number" && Number.isInteger(lines) && lines >= 0 && lines <= 2 ? lines : SQL_DEFAULTS.linesBetweenQueries,
    wrap: typeof data.wrap === "boolean" ? data.wrap : SQL_DEFAULTS.wrap,
  }
}

/** The options object sql-formatter's `format` takes for these settings. */
export function formatterOptions(s: SqlSettings) {
  return {
    language: s.dialect,
    keywordCase: s.keywordCase,
    // Type names (INT, VARCHAR) follow the keywords; function names are left as typed.
    dataTypeCase: s.keywordCase,
    tabWidth: s.indent === "4" ? 4 : 2,
    useTabs: s.indent === "tab",
    logicalOperatorNewline: s.logicalOperatorNewline,
    linesBetweenQueries: s.linesBetweenQueries,
  }
}
