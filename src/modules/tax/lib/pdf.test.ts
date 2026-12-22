import { PDFDocument } from "pdf-lib"
import { describe, expect, it } from "vitest"
import type { TaxYearDetail } from "../schema"
import { deadlinesFor } from "./deadlines"
import { verdictFor, type Answers } from "./path"
import { renderTaxPdf, taxPdfName } from "./pdf"
import { summarize } from "./summary"

const answers: Answers = { employers: "sequential", sideJob: null, declaration: "yes", otherIncome: "none", foreignIncome: "no" }

const detail: TaxYearDetail = {
  id: "y",
  year: 2026,
  today: "2026-12-22",
  answers,
  filing: "employer",
  notes: "Ask about the tips.\nAnd the DPP in March.",
  items: Array.from({ length: 30 }, (_, i) => ({
    id: `i${i}`,
    kind: i === 0 ? "employer-income" : "custom",
    title: i === 0 ? "Income confirmation from the employer" : `Paper ${i} · ěščřžýáíé 🧾 Ж`,
    czech: i === 0 ? "Potvrzení o zdanitelných příjmech ze závislé činnosti" : "",
    hint: "",
    rule: null,
    status: i % 3 === 0 ? "ready" : "missing",
    note: i === 1 ? "Comes by post" : "",
    files: i === 0 ? [{ id: "f", name: "potvrzeni-2026.pdf", size: 1000, mime: "application/pdf" }] : [],
  })),
  counts: { total: 30, ready: 10, requested: 0, missing: 20, notNeeded: 0 },
  verdict: verdictFor(answers, "15 Feb 2027"),
  deadlines: deadlinesFor(2026),
  main: "settlement",
  suggestions: [],
  addable: [],
  excludedCount: 0,
  rulesNote: null,
  folderId: null,
}

describe("the tax year PDF", () => {
  it("renders the checklist, deadlines and Budget totals over several A4 pages", async () => {
    const money = summarize(
      2026,
      [
        {
          id: "a",
          accountId: "m",
          accountName: "Main",
          currency: "CZK",
          categoryId: "s",
          categoryName: "Salary",
          amountMinor: 3_000_000,
          occurredOn: "2026-01-15",
          note: "",
          tags: ["salary"],
          transferId: null,
        },
        {
          id: "b",
          accountId: "m",
          accountName: "Main",
          currency: "CZK",
          categoryId: null,
          categoryName: null,
          amountMinor: -100_000,
          occurredOn: "2026-05-01",
          note: "Red Cross",
          tags: ["tax-donation"],
          transferId: null,
        },
      ],
      "CZK",
      new Set(),
    )
    const bytes = await renderTaxPdf({ detail, money, timezone: "Europe/Prague" }, new Date("2026-12-22T10:00:00Z"))
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe("%PDF-")
    const doc = await PDFDocument.load(bytes)
    expect(doc.getPageCount()).toBeGreaterThan(1)
    expect(doc.getTitle()).toBe("Tax year 2026: checklist")
    expect(taxPdfName(2026)).toBe("tax-year-2026.pdf")
  })

  it("renders without Budget", async () => {
    const bytes = await renderTaxPdf({ detail: { ...detail, items: [] }, money: null, timezone: "UTC" })
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1)
  })
})
