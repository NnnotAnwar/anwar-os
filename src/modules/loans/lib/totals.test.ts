import { describe, expect, it } from "vitest"
import { balances, balanceSentence, sumByCurrency, sumLabel, type MoneyLoan } from "./totals"

// Intl puts a no-break space after the currency code.
const plain = (s: string) => s.replace(/\u00a0/g, " ")

// Written with a flat amount and currency for brevity; null amount = a thing, not money.
type Over = Partial<Omit<MoneyLoan, "amount">> & { amountMinor?: number | null; currency?: string | null }
const loan = ({ amountMinor = 50000, currency = "CZK", ...over }: Over): MoneyLoan => ({
  direction: "lent",
  status: "out",
  amount: amountMinor === null || currency === null ? null : { minor: amountMinor, currency },
  personId: "petr",
  name: "Petr",
  ...over,
})

describe("balances", () => {
  it("nets what was lent and borrowed per person and currency", () => {
    const list = [
      loan({ amountMinor: 100000 }),
      loan({ amountMinor: 50000 }),
      loan({ direction: "borrowed", amountMinor: 30000 }),
      loan({ currency: "EUR", amountMinor: 2000 }),
      loan({ personId: "anna", name: "Anna", direction: "borrowed", amountMinor: 50000 }),
    ]
    expect(balances(list)).toEqual([
      { personId: "anna", name: "Anna", currency: "CZK", netMinor: -50000 },
      { personId: "petr", name: "Petr", currency: "CZK", netMinor: 120000 },
      { personId: "petr", name: "Petr", currency: "EUR", netMinor: 2000 },
    ])
  })

  it("leaves out things, closed loans and what evens out; joins unlinked names case-blind", () => {
    const list = [
      loan({ amountMinor: null, currency: null }),
      loan({ status: "returned" }),
      loan({ personId: null, name: "Marek", amountMinor: 1000 }),
      loan({ personId: null, name: "marek", amountMinor: 500 }),
      loan({ personId: "eva", name: "Eva" }),
      loan({ personId: "eva", name: "Eva", direction: "borrowed" }),
    ]
    expect(balances(list)).toEqual([{ personId: null, name: "Marek", currency: "CZK", netMinor: 1500 }])
  })
})

describe("sentences and sums", () => {
  it("says who owes whom", () => {
    expect(plain(balanceSentence({ name: "Petr", currency: "CZK", netMinor: 150000 }))).toBe("Petr owes you CZK 1,500")
    expect(plain(balanceSentence({ name: "Anna", currency: "EUR", netMinor: -2050 }))).toBe("You owe Anna €20.50")
  })

  it("sums open amounts per currency, largest first", () => {
    const sums = sumByCurrency([loan({ amountMinor: 1000, currency: "EUR" }), loan({}), loan({ amountMinor: 25000 }), loan({ status: "written_off" })])
    expect(sums).toEqual([
      { currency: "CZK", minor: 75000 },
      { currency: "EUR", minor: 1000 },
    ])
    expect(plain(sumLabel(sums))).toBe("CZK 750 + €10")
  })
})
