import { describe, expect, it } from "vitest"
import { findMoney, matchPerson, parseLoanText, PARSE_HINT } from "./parse"

const people = [
  { id: "p-petr", name: "Petr Novák" },
  { id: "p-petya", name: "Петя" },
  { id: "p-anna", name: "Anna" },
  { id: "p-anya", name: "Аня Смирнова" },
  { id: "p-jan1", name: "Jan Dvořák" },
  { id: "p-jan2", name: "Jan Svoboda" },
]

const parse = (text: string) => {
  const result = parseLoanText(text, people)
  if (!result.ok) throw new Error(result.error)
  return result.loan
}

describe("parseLoanText", () => {
  it("reads who (from People by first name) and what", () => {
    expect(parse("Petr drill")).toEqual({ personId: "p-petr", name: "Petr Novák", what: "drill", money: null, note: "" })
  })

  it("takes the full name when it's typed out", () => {
    expect(parse("Petr Novák book 'Piranesi'")).toMatchObject({ personId: "p-petr", what: "book 'Piranesi'" })
    expect(parse("jan svoboda ladder")).toMatchObject({ personId: "p-jan2", name: "Jan Svoboda", what: "ladder" })
  })

  it("reads money with a currency, the rest is what it was for", () => {
    expect(parse("Anna 500 czk")).toMatchObject({ personId: "p-anna", what: "", money: { minor: 50000, currency: "CZK" } })
    expect(parse("Anna 1 500 Kč rent")).toMatchObject({ what: "rent", money: { minor: 150000, currency: "CZK" } })
    expect(parse("Anna €20 tickets")).toMatchObject({ what: "tickets", money: { minor: 2000, currency: "EUR" } })
    expect(parse("Anna 12,50 eur")).toMatchObject({ money: { minor: 1250, currency: "EUR" } })
    expect(parse("Anna 300 крон")).toMatchObject({ money: { minor: 30000, currency: "CZK" } })
  })

  it("takes a bare amount alone as money in the default currency, but '2 chairs' is a thing", () => {
    expect(parse("Anna 500")).toMatchObject({ what: "", money: { minor: 50000, currency: "CZK" } })
    expect(parseLoanText("Anna 500", people, "EUR")).toMatchObject({ ok: true, loan: { money: { currency: "EUR" } } })
    expect(parse("Anna 2 chairs")).toMatchObject({ what: "2 chairs", money: null })
  })

  it("reads a voice transcript: skips the verb, finds the name with another ending", () => {
    expect(parse("дал Пете дрель")).toEqual({ personId: "p-petya", name: "Петя", what: "дрель", money: null, note: "" })
    expect(parse("взяла у Ани 500 крон")).toMatchObject({ personId: "p-anya", name: "Аня Смирнова", money: { minor: 50000, currency: "CZK" } })
    expect(parse("půjčil jsem Petrovi vrtačku")).toMatchObject({ personId: "p-petr", what: "vrtačku" })
    expect(parse("I lent Anna my tent")).toMatchObject({ personId: "p-anna", what: "my tent" })
  })

  it("keeps a name People doesn't know, capitalised", () => {
    expect(parse("marek tent")).toEqual({ personId: null, name: "Marek", what: "tent", money: null, note: "" })
    expect(parse("дал Васе палатку")).toMatchObject({ personId: null, name: "Васе", what: "палатку" })
  })

  it("doesn't guess between two people with the same first name", () => {
    expect(parse("Jan ladder")).toMatchObject({ personId: null, name: "Jan", what: "ladder" })
  })

  it("puts more lines into the note", () => {
    expect(parse("Petr drill\nthe big one, with the case")).toMatchObject({ what: "drill", note: "the big one, with the case" })
  })

  it("needs who and what", () => {
    expect(parseLoanText("drill", people)).toEqual({ ok: false, error: PARSE_HINT })
    expect(parseLoanText("  ", people)).toEqual({ ok: false, error: PARSE_HINT })
    expect(parseLoanText("Petr Novák", people)).toEqual({ ok: false, error: PARSE_HINT })
  })
})

describe("matchPerson", () => {
  it("never matches on a word too short to tell", () => {
    expect(matchPerson(["Pe", "drill"], people)).toBeNull()
  })
})

describe("findMoney", () => {
  it("ignores numbers without a currency inside other text", () => {
    expect(findMoney("book 2", "CZK")).toBeNull()
    expect(findMoney("12 eur for pizza", "CZK")).toEqual({ money: { minor: 1200, currency: "EUR" }, rest: "for pizza" })
    expect(findMoney("250,- beer", "CZK")).toEqual({ money: { minor: 25000, currency: "CZK" }, rest: "beer" })
  })
})
