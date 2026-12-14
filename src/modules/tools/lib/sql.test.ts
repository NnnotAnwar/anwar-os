import { describe, expect, it } from "vitest"
import {
  SQL_DEFAULTS,
  SQL_DIALECTS,
  formatterOptions,
  minifySql,
  parseSqlSettings,
  readFormatError,
  tokenizeSql,
  type SqlDialect,
} from "./sql"

const types = (sql: string, dialect?: SqlDialect) =>
  tokenizeSql(sql, dialect)
    .filter((t) => t.type !== "whitespace")
    .map((t) => `${t.type}:${t.text}`)

describe("tokenizeSql", () => {
  it("round-trips the input exactly", () => {
    const samples = [
      "SELECT a, 'it''s' AS s -- note\nFROM t /* x */ WHERE b = $1;",
      "select $fn$ body; 'q' $fn$, E'a\\'b', 1.5e3, .5, 0xFF",
      "unterminated 'string",
      "/* unterminated comment",
      "",
    ]
    for (const sql of samples) {
      for (const { value } of SQL_DIALECTS) {
        expect(tokenizeSql(sql, value).map((t) => t.text).join("")).toBe(sql)
      }
    }
  })

  it("finds keywords case-insensitively but not inside strings or identifiers", () => {
    expect(types("select name from \"select\" where x = 'from where'")).toEqual([
      "keyword:select",
      "word:name",
      "keyword:from",
      'quoted:"select"',
      "keyword:where",
      "word:x",
      "punct:=",
      "string:'from where'",
    ])
  })

  it("handles doubled quotes inside strings", () => {
    expect(types("'it''s' x")).toEqual(["string:'it''s'", "word:x"])
  })

  it("reads line and block comments", () => {
    expect(types("a -- SELECT 'x\nb /* FROM ' */ c")).toEqual([
      "word:a",
      "comment:-- SELECT 'x",
      "word:b",
      "comment:/* FROM ' */",
      "word:c",
    ])
  })

  it("nests block comments in PostgreSQL only", () => {
    expect(types("/* a /* b */ c */ d", "postgresql")).toEqual(["comment:/* a /* b */ c */", "word:d"])
    expect(types("/* a /* b */ c", "mysql")[0]).toBe("comment:/* a /* b */")
  })

  it("reads dollar-quoted strings in PostgreSQL", () => {
    expect(types("SELECT $$it's -- not a comment$$, $body$ a $$ b $body$, $1", "postgresql")).toEqual([
      "keyword:SELECT",
      "string:$$it's -- not a comment$$",
      "punct:,",
      "string:$body$ a $$ b $body$",
      "punct:,",
      "param:$1",
    ])
  })

  it("keeps $1 a parameter where dollar quoting doesn't exist", () => {
    expect(types("$1 $$x$$", "mysql")).toEqual(["param:$1", "punct:$", "punct:$", "word:x$$"])
  })

  it("reads E'' escape strings with backslashes", () => {
    expect(types("E'a\\'b' c", "postgresql")).toEqual(["word:E", "string:'a\\'b'", "word:c"])
    // Without the E prefix a backslash is a plain character in PostgreSQL.
    expect(types("'a\\' b", "postgresql")).toEqual(["string:'a\\'", "word:b"])
  })

  it("follows MySQL rules: backslash escapes, # comments, -- needs a space", () => {
    expect(types("'a\\'b' # note\nx--1 -- c", "mysql")).toEqual([
      "string:'a\\'b'",
      "comment:# note",
      "word:x",
      "punct:-",
      "punct:-",
      "number:1",
      "comment:-- c",
    ])
    expect(types('"a b"', "mysql")).toEqual(['string:"a b"'])
  })

  it("reads [brackets] and #temp tables in T-SQL", () => {
    expect(types("SELECT [order date] FROM #tmp", "transactsql")).toEqual([
      "keyword:SELECT",
      "quoted:[order date]",
      "keyword:FROM",
      "word:#tmp",
    ])
  })

  it("reads BigQuery triple-quoted strings", () => {
    expect(types("SELECT '''it's\n'' fine''' AS t", "bigquery")).toEqual([
      "keyword:SELECT",
      "string:'''it's\n'' fine'''",
      "keyword:AS",
      "word:t",
    ])
  })

  it("reads numbers, parameters and casts", () => {
    expect(types("x::int + 1.5e-3 - .5 + 0x1F = :name AND y = ?", "postgresql")).toEqual([
      "word:x",
      "punct::",
      "punct::",
      "keyword:int",
      "punct:+",
      "number:1.5e-3",
      "punct:-",
      "number:.5",
      "punct:+",
      "number:0x1F",
      "punct:=",
      "param::name",
      "keyword:AND",
      "word:y",
      "punct:=",
      "param:?",
    ])
  })
})

describe("minifySql", () => {
  it("collapses whitespace and tightens around punctuation", () => {
    expect(minifySql("SELECT\n  a ,\n  b\nFROM\n  t\nWHERE\n  f ( x )   = 1 ;")).toBe("SELECT a,b FROM t WHERE f (x) = 1;")
  })

  it("keeps strings with spaces and keywords intact", () => {
    expect(minifySql("SELECT  'a   b\n  FROM  c' ,  \"x   y\"\nFROM t")).toBe("SELECT 'a   b\n  FROM  c',\"x   y\" FROM t")
  })

  it("keeps a line break after a line comment", () => {
    expect(minifySql("SELECT a -- the id\n  , b\nFROM t")).toBe("SELECT a -- the id\n,b FROM t")
  })

  it("keeps block comments as they are", () => {
    expect(minifySql("SELECT /* keep   this\n  */  a")).toBe("SELECT /* keep   this\n  */ a")
  })

  it("keeps dollar-quoted bodies untouched in PostgreSQL", () => {
    const body = "$$\nBEGIN\n  RETURN 1;  -- one\nEND;\n$$"
    expect(minifySql(`CREATE FUNCTION f() RETURNS int AS ${body}\n  LANGUAGE plpgsql;`, "postgresql")).toBe(
      `CREATE FUNCTION f() RETURNS int AS ${body} LANGUAGE plpgsql;`,
    )
  })

  it("never joins tokens that weren't touching", () => {
    expect(minifySql("a - -1")).toBe("a - -1")
    expect(minifySql("x <\n= y")).toBe("x < = y")
  })

  it("puts each statement on its own line", () => {
    expect(minifySql("SELECT 1;\n\n\nSELECT 2;\n")).toBe("SELECT 1;\nSELECT 2;")
    expect(minifySql("SELECT 1; SELECT 2")).toBe("SELECT 1; SELECT 2")
  })

  it("keeps the break between adjacent PostgreSQL string literals", () => {
    expect(minifySql("SELECT 'a'\n  'b'", "postgresql")).toBe("SELECT 'a'\n'b'")
  })

  it("trims leading and trailing whitespace", () => {
    expect(minifySql("  \n SELECT 1 \n ")).toBe("SELECT 1")
    expect(minifySql("   ")).toBe("")
  })
})

describe("readFormatError", () => {
  it("reads the lexer error", () => {
    const error = new Error('Parse error: Unexpected "¤ FROM t" at line 1 column 8.\nSQL dialect used: "postgresql".')
    expect(readFormatError(error)).toEqual({ message: "Can’t read “¤” at line 1, column 8.", line: 1, column: 8 })
  })

  it("reads an early end", () => {
    const error = new Error("Parse error at token: «EOF» at line 1 column 25\nUnexpected EOF token: {...}")
    expect(readFormatError(error)).toMatchObject({ line: 1, column: 25 })
    expect(readFormatError(error).message).toMatch(/ends too early at line 1, column 25/)
  })

  it("reads a parser token error", () => {
    const error = new Error("Parse error at token: ) at line 2 column 3\nUnexpected CLOSE_PAREN token")
    expect(readFormatError(error).message).toBe("Unexpected “)” at line 2, column 3.")
  })

  it("falls back to the first line", () => {
    expect(readFormatError(new Error("Something odd\nmore"))).toEqual({ message: "Something odd", line: undefined, column: undefined })
  })
})

describe("settings", () => {
  it("falls back to defaults for missing or broken data", () => {
    expect(parseSqlSettings(null)).toEqual(SQL_DEFAULTS)
    expect(parseSqlSettings("{not json")).toEqual(SQL_DEFAULTS)
    expect(parseSqlSettings('{"dialect":"oracle","indent":"8","linesBetweenQueries":9,"wrap":"yes"}')).toEqual(SQL_DEFAULTS)
  })

  it("keeps valid saved values", () => {
    const saved = { dialect: "mysql", keywordCase: "lower", indent: "tab", logicalOperatorNewline: "after", linesBetweenQueries: 2, wrap: true }
    expect(parseSqlSettings(JSON.stringify(saved))).toEqual(saved)
  })

  it("maps to sql-formatter options", () => {
    expect(formatterOptions({ ...SQL_DEFAULTS, indent: "tab", keywordCase: "lower" })).toMatchObject({
      language: "postgresql",
      keywordCase: "lower",
      dataTypeCase: "lower",
      useTabs: true,
    })
    expect(formatterOptions({ ...SQL_DEFAULTS, indent: "4" }).tabWidth).toBe(4)
  })
})
