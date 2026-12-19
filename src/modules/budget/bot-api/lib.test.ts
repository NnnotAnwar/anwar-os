import { describe, expect, it } from "vitest"
import { sign, signedHeaders, verifyRequest, type SignedParts } from "@/lib/signed-request"
import { BUDGET_BOT_SIGNATURE_HEADERS, findAccount, ORIGINAL_NOTE_SQL, originalText, rankCategories, splitOriginal, toBotExpense, withOriginal } from "./lib"

const SECRET = "test-secret-0123456789abcdef0123456789abcdef"
const NOW = 1_794_830_400_000
const parts: SignedParts = {
  timestamp: "1794830400",
  nonce: "abcdef0123456789abcdef",
  method: "POST",
  path: "/api/internal/budget-bot/expenses/quick",
  body: '{"text":"250 food lunch ✓"}',
}

describe("expense bot request signatures", () => {
  it("match the shared test vector (bots/expenses/tests/test_signing.py)", () => {
    expect(sign(SECRET, parts)).toBe("fde551cc4398412fb49928d0a96a9de3aaafa0aebdec48b0dd3e260e94a336f4")
  })

  it("use their own headers: an osbot-style signature is not accepted", () => {
    const headers = new Headers(signedHeaders(SECRET, { ...parts }, BUDGET_BOT_SIGNATURE_HEADERS))
    expect([...headers.keys()].sort()).toEqual(["x-budget-bot-nonce", "x-budget-bot-signature", "x-budget-bot-timestamp"])
    const ok = verifyRequest({ secret: SECRET, method: parts.method, path: parts.path, body: parts.body, headers, names: BUDGET_BOT_SIGNATURE_HEADERS, nowMs: NOW })
    expect(ok).toEqual({ ok: true })

    const osbot = new Headers({
      "x-osbot-timestamp": parts.timestamp,
      "x-osbot-nonce": parts.nonce,
      "x-osbot-signature": sign(SECRET, parts),
    })
    expect(
      verifyRequest({ ...parts, secret: SECRET, headers: osbot, names: BUDGET_BOT_SIGNATURE_HEADERS, nowMs: NOW }),
    ).toEqual({ ok: false, reason: "missing" })
  })
})

describe("expense shape", () => {
  it("turns a money-out transaction into a positive expense with its recording time", () => {
    expect(
      toBotExpense({
        id: "t1",
        amountMinor: -25050,
        currency: "CZK",
        categoryId: "c1",
        categoryName: "Food",
        note: "lunch",
        occurredOn: "2026-11-23",
        createdAt: new Date("2026-11-23T11:15:00.000Z"),
        accountId: "a1",
        accountName: "Main account",
      }),
    ).toEqual({
      id: "t1",
      kind: "expense",
      amountMinor: 25050,
      currency: "CZK",
      categoryId: "c1",
      categoryName: "Food",
      note: "lunch",
      original: null,
      occurredOn: "2026-11-23",
      recordedAt: "2026-11-23T11:15:00.000Z",
      accountId: "a1",
      accountName: "Main account",
    })
  })
})

describe("income and other currencies", () => {
  const row = {
    id: "t2",
    amountMinor: -30240,
    currency: "CZK",
    categoryId: "c1",
    categoryName: "Food",
    note: "lunch · 12.00 EUR",
    occurredOn: "2026-12-19",
    createdAt: "2026-12-19T11:00:00Z",
    accountId: "a1",
    accountName: "Main account",
  }

  it("reads the original amount off the end of the note", () => {
    expect(toBotExpense(row)).toMatchObject({ kind: "expense", amountMinor: 30240, note: "lunch", original: { amountMinor: 1200, currency: "EUR" } })
    expect(toBotExpense({ ...row, note: "12.50 USD" })).toMatchObject({ note: "", original: { amountMinor: 1250, currency: "USD" } })
    expect(toBotExpense({ ...row, amountMinor: 2500000, note: "salary" })).toMatchObject({ kind: "income", amountMinor: 2500000, original: null })
  })

  it("leaves notes alone that only look similar", () => {
    for (const note of ["paid 12.00 EUR", "lunch · 12 EUR", "lunch · 12.00 eur", "lunch · 0.00 EUR"]) {
      expect(splitOriginal(note, "CZK")).toEqual({ note, original: null })
    }
    // In the account's own currency it is just a note.
    expect(splitOriginal("lunch · 12.00 CZK", "CZK")).toEqual({ note: "lunch · 12.00 CZK", original: null })
  })

  it("writes the original so it reads back exactly", () => {
    const original = { amountMinor: 123456, currency: "EUR" }
    expect(originalText(original)).toBe("1234.56 EUR")
    expect(withOriginal("lunch", original)).toBe("lunch · 1234.56 EUR")
    expect(withOriginal("  ", original)).toBe("1234.56 EUR")
    expect(withOriginal("lunch ", null)).toBe("lunch")
    expect(splitOriginal(withOriginal("lunch", original), "CZK")).toEqual({ note: "lunch", original })
    const long = withOriginal("x".repeat(600), original)
    expect(long).toHaveLength(500)
    expect(splitOriginal(long, "CZK").original).toEqual(original)
  })

  it("matches the same suffix in Postgres as in JS", () => {
    // ORIGINAL_NOTE_SQL is a POSIX regex; as a JS regex it must find the same suffix.
    const re = new RegExp(ORIGINAL_NOTE_SQL)
    expect("lunch · 12.00 EUR".replace(re, "")).toBe("lunch")
    expect("12.00 EUR".replace(re, "")).toBe("")
    expect("paid 12.00 EUR".replace(re, "")).toBe("paid 12.00 EUR")
  })
})

describe("transfer accounts", () => {
  const accounts = [
    { id: "a", name: "Main account", kind: "bank" },
    { id: "b", name: "Hotovost", kind: "cash" },
    { id: "c", name: "Spořicí účet", kind: "savings" },
  ]

  it("matches by name (accents ignored), then by kind", () => {
    expect(findAccount(accounts, "sporici")?.id).toBe("c")
    expect(findAccount(accounts, "main")?.id).toBe("a")
    expect(findAccount(accounts, "savings")?.id).toBe("c")
    expect(findAccount(accounts, "Cash")?.id).toBe("b")
    expect(findAccount(accounts, "crypto")).toBeNull()
  })
})

describe("picker order", () => {
  const categories = [
    { id: "food", name: "Food" },
    { id: "fun", name: "Fun" },
    { id: "health", name: "Health" },
    { id: "other", name: "Other" },
  ]

  it("puts the most used first, ties by recency, the rest by name", () => {
    const ranked = rankCategories(categories, [
      { categoryId: "health", uses: 2, lastUsedAt: "2026-11-01 10:00:00+00" },
      { categoryId: "fun", uses: 2, lastUsedAt: "2026-11-20 10:00:00+00" },
      { categoryId: "other", uses: 5, lastUsedAt: "2026-10-01 10:00:00+00" },
    ])
    expect(ranked.map((c) => [c.id, c.uses])).toEqual([
      ["other", 5],
      ["fun", 2],
      ["health", 2],
      ["food", 0],
    ])
  })

  it("keeps name order without any usage", () => {
    expect(rankCategories(categories, []).map((c) => c.id)).toEqual(["food", "fun", "health", "other"])
  })
})
