import { describe, expect, it } from "vitest"
import { checkDocument, checkDocuments, monthsBetween } from "./documents-check"

const trip = { startsOn: "2027-05-01", endsOn: "2027-05-08", validityMonths: 6 }
const today = "2026-12-22"
const doc = (expiresOn: string, kind: "passport" | "id_card" | "insurance" | "residence_permit" = "passport", name = "Passport") => ({
  id: `${name}-${expiresOn}`,
  name,
  kind,
  expiresOn,
})

describe("the documents check", () => {
  it("counts whole months", () => {
    expect(monthsBetween("2027-05-08", "2027-11-08")).toBe(6)
    expect(monthsBetween("2027-05-08", "2027-11-07")).toBe(5)
    expect(monthsBetween("2027-05-08", "2027-05-20")).toBe(0)
    expect(monthsBetween("2027-05-08", "2027-05-01")).toBe(0)
  })

  it("is fine when the passport outlasts the return by the rule", () => {
    expect(checkDocument(doc("2027-11-08"), trip, today)).toMatchObject({ tone: "ok", message: "Valid until 8 Nov 2027." })
  })

  it("warns when a passport or ID card expires within the months after the return", () => {
    expect(checkDocument(doc("2027-08-20"), trip, today)).toMatchObject({
      tone: "warn",
      message: "Expires 3 months after you return: the rule is 6 months. Check the entry rules or renew it.",
    })
    expect(checkDocument(doc("2027-05-20", "id_card", "ID card"), trip, today).message).toMatch(/^Expires 12 days after you return/)
    expect(checkDocument(doc("2027-05-08"), trip, today).message).toMatch(/^Expires on the day you return/)
  })

  it("leaves the months rule to passports and ID cards, and to a rule above 0", () => {
    expect(checkDocument(doc("2027-05-20", "insurance", "Insurance"), trip, today).tone).toBe("ok")
    expect(checkDocument(doc("2027-05-20", "residence_permit", "Visa"), trip, today).tone).toBe("ok")
    expect(checkDocument(doc("2027-05-20"), { ...trip, validityMonths: 0 }, today).tone).toBe("ok")
    expect(checkDocument(doc("2027-07-20"), { ...trip, validityMonths: 3 }, today).message).toBe(
      "Expires 2 months after you return: the rule is 3 months. Check the entry rules or renew it.",
    )
  })

  it("is bad when it has expired, expires before leaving, or during the trip", () => {
    expect(checkDocument(doc("2026-12-01"), trip, today)).toMatchObject({ tone: "bad", message: "Expired on 1 Dec 2026. Renew it before the trip." })
    expect(checkDocument(doc("2027-03-01"), trip, today)).toMatchObject({ tone: "bad", message: "Expires on 1 Mar 2027, before you leave." })
    expect(checkDocument(doc("2027-05-04", "insurance", "Insurance"), trip, today)).toMatchObject({
      tone: "bad",
      message: "Runs out during the trip, on 4 May 2027.",
    })
  })

  it("doesn't flag anything once the trip is over", () => {
    const after = "2027-06-01"
    expect(checkDocument(doc("2027-05-20"), trip, after)).toMatchObject({ tone: "ok", message: "Expired on 20 May 2027." })
    expect(checkDocument(doc("2027-05-04", "insurance", "Insurance"), trip, after).tone).toBe("ok")
    expect(checkDocument(doc("2027-08-20"), trip, after)).toMatchObject({ tone: "ok", message: "Valid until 20 Aug 2027." })
    expect(checkDocuments([doc("2027-03-01"), doc("2027-05-20", "id_card", "ID card")], trip, after).tone).toBe("ok")
    // On the last day it still counts.
    expect(checkDocument(doc("2027-05-04", "insurance", "Insurance"), trip, "2027-05-08").tone).toBe("bad")
  })

  it("sorts the worst first and sums up with the worst tone", () => {
    const check = checkDocuments([doc("2028-01-01", "passport", "A"), doc("2027-06-01", "id_card", "B"), doc("2027-05-02", "insurance", "C")], trip, today)
    expect(check.documents.map((d) => [d.name, d.tone])).toEqual([
      ["C", "bad"],
      ["B", "warn"],
      ["A", "ok"],
    ])
    expect(check).toMatchObject({ tone: "bad", validUntil: "2027-11-08", months: 6 })
    expect(checkDocuments([], trip, today).tone).toBe("ok")
  })

  it("never carries anything but names, kinds and dates", () => {
    const [checked] = checkDocuments([{ ...doc("2028-01-01"), number: "123456789" } as ReturnType<typeof doc>], trip, today).documents
    expect(Object.keys(checked!).sort()).toEqual(["expiresOn", "id", "kind", "message", "name", "tone"])
  })
})
