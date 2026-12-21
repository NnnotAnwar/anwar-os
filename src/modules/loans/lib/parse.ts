// One line to a loan, for osbot's /lent and /borrowed and its "Save this to…"
// buttons (unit-tested in parse.test.ts). No language model, just rules:
//
//   "Petr drill"                 → Petr (from People when one matches), "drill"
//   "Anna 500 czk"               → Anna, 500 CZK
//   "Petr Novák 1 500 Kč rent"   → Petr Novák, 1 500 CZK, "rent"
//   "дал Пете дрель"             → a voice transcript: the leading verb is
//                                  skipped and "Пете" finds Петя in People
//
// Who: the first word or words, matched against People by full name, then
// first name, then loosely (Пете / Петя, Petrovi / Petr: names change their
// ending in Czech and Russian). No match: the first word is the name.
// What: the rest. Money: an amount with a currency ("500 czk", "€20",
// "300 крон"), the way the expense bot reads them, or a bare amount alone
// ("Anna 500", in `defaultCurrency`). "2 chairs" stays a thing.
// Lines after the first become the note.

import { parseAmount } from "@/modules/budget/lib/money"
import { fold } from "@/modules/budget/lib/quick-add"

export type ParsePerson = { id: string; name: string }

export type ParsedLoan = {
  personId: string | null
  name: string
  what: string
  money: { minor: number; currency: string } | null
  note: string
}

export type ParseResult = { ok: true; loan: ParsedLoan } | { ok: false; error: string }

export const PARSE_HINT = "Send who and what, e.g. “Petr drill” or “Anna 500 CZK”."

/** Words a sentence may start with before the name ("I lent", "дал", "půjčil jsem", "borrowed from"), folded. */
const FILLERS = new Set([
  "i",
  "lent",
  "lend",
  "gave",
  "borrowed",
  "borrow",
  "from",
  "to",
  "я",
  "дал",
  "дала",
  "одолжил",
  "одолжила",
  "занял",
  "заняла",
  "взял",
  "взяла",
  "у",
  "pujcil",
  "pujcila",
  "jsem",
  "mi",
  "od",
])

// The currencies Budget knows, the way people type and say them (mirrors
// CURRENCY_WORDS in bots/expenses/expenses_bot/money.py).
const SYMBOLS: Record<string, string> = { "€": "EUR", $: "USD", "£": "GBP", "₸": "KZT", "₽": "RUB" }
const WORDS: Record<string, string> = {
  czk: "CZK",
  kč: "CZK",
  kc: "CZK",
  ",-": "CZK",
  korun: "CZK",
  koruny: "CZK",
  koruna: "CZK",
  крон: "CZK",
  кроны: "CZK",
  крона: "CZK",
  eur: "EUR",
  euro: "EUR",
  euros: "EUR",
  eura: "EUR",
  евро: "EUR",
  usd: "USD",
  dollar: "USD",
  dollars: "USD",
  доллар: "USD",
  доллара: "USD",
  долларов: "USD",
  dolarů: "USD",
  dolary: "USD",
  gbp: "GBP",
  pounds: "GBP",
  liber: "GBP",
  фунтов: "GBP",
  фунта: "GBP",
  pln: "PLN",
  zł: "PLN",
  злотых: "PLN",
  zlotých: "PLN",
  kzt: "KZT",
  tenge: "KZT",
  тенге: "KZT",
  rub: "RUB",
  руб: "RUB",
  рубль: "RUB",
  рубля: "RUB",
  рублей: "RUB",
  chf: "CHF",
  франков: "CHF",
  franků: "CHF",
  francs: "CHF",
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
const SYMBOL = Object.keys(SYMBOLS).map(escape).join("|")
const SUFFIX = [...Object.keys(WORDS), ...Object.keys(SYMBOLS)]
  .sort((a, b) => b.length - a.length)
  .map(escape)
  .join("|")
// "1 500" / "1 500,50" (grouped with spaces) or "1500" / "1,500.50" / "15,5".
const NUMBER = String.raw`\d{1,3}(?:[  ]\d{3})+(?:[.,]\d{1,2})?|\d(?:[\d.,]*\d)?`
const MONEY = new RegExp(String.raw`(?<![\p{L}\p{N}])(?:(${SYMBOL})\s*)?(${NUMBER})(?:\s*(${SUFFIX}))?(?![\p{L}\p{N}])`, "giu")

/** An amount with a currency in `text`, or the whole text being a bare amount; the rest is what's left. */
export function findMoney(text: string, defaultCurrency: string): { money: { minor: number; currency: string }; rest: string } | null {
  for (const match of text.matchAll(MONEY)) {
    const [whole, pre, number, post] = match
    const named = pre ? SYMBOLS[pre] : post ? (SYMBOLS[post] ?? WORDS[post.toLowerCase()]) : null
    const alone = whole.trim() === text.trim()
    if (!named && !alone) continue
    const amount = parseAmount(number!)
    if (!amount || amount.minor <= 0) continue
    const rest = `${text.slice(0, match.index)} ${text.slice(match.index! + whole.length)}`.replace(/\s+/g, " ").trim()
    return { money: { minor: amount.minor, currency: named ?? defaultCurrency }, rest }
  }
  return null
}

/** "Пете" ~ "Петя", "Petrovi" ~ "Petr", "Ани" ~ "Аня": the same name with another ending. */
function looselyMatches(word: string, name: string) {
  if (name.length < 3 || word.length < 3) return false
  if (word.length === name.length && word.slice(0, -1) === name.slice(0, -1)) return true
  const stem = name.length >= 4 ? name.slice(0, -1) : name
  return word.startsWith(stem) && word.length <= name.length + 3
}

/** The person the first words name, and how many words that took; a unique match only. */
export function matchPerson(words: readonly string[], people: readonly ParsePerson[]): { person: ParsePerson; used: number } | null {
  const folded = people.map((p) => ({ person: p, full: fold(p.name), first: fold(p.name).split(" ")[0] ?? "" }))
  const unique = (list: typeof folded) => (list.length === 1 ? list[0]!.person : null)
  // The full name, longest first ("Petr Novák" before "Petr").
  for (let n = Math.min(3, words.length); n >= 1; n--) {
    const text = fold(words.slice(0, n).join(" "))
    const hit = unique(folded.filter((p) => p.full === text))
    if (hit) return { person: hit, used: n }
  }
  const first = fold(words[0] ?? "")
  if (!first) return null
  const byFirst = folded.filter((p) => p.first === first)
  if (byFirst.length) {
    const hit = unique(byFirst)
    return hit ? { person: hit, used: 1 } : null
  }
  const loose = unique(folded.filter((p) => looselyMatches(first, p.first)))
  return loose ? { person: loose, used: 1 } : null
}

const capitalized = (word: string) => word.charAt(0).toLocaleUpperCase() + word.slice(1)

export function parseLoanText(input: string, people: readonly ParsePerson[], defaultCurrency = "CZK"): ParseResult {
  const [line = "", ...more] = input.trim().split("\n")
  const note = more.join("\n").trim().slice(0, 2000)
  let words = line.split(/\s+/).filter(Boolean)
  // Leading filler, as long as something is left to name and say.
  while (words.length > 2 && FILLERS.has(fold(words[0]!))) words = words.slice(1)
  if (words.length < 2) return { ok: false, error: PARSE_HINT }

  const matched = matchPerson(words, people)
  const name = matched ? matched.person.name : capitalized(words[0]!)
  const rest = words.slice(matched ? matched.used : 1).join(" ")
  if (!rest.trim()) return { ok: false, error: PARSE_HINT }

  const found = findMoney(rest, defaultCurrency)
  const what = (found ? found.rest : rest).slice(0, 200).trim()
  return {
    ok: true,
    loan: { personId: matched?.person.id ?? null, name: name.slice(0, 120), what, money: found?.money ?? null, note },
  }
}
