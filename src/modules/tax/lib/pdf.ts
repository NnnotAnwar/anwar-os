// The tax year as an A4 PDF for an advisor: the answers and the likely path,
// the deadlines, the checklist with each paper's status and attached file
// names, and the year's money from Budget (income, candidate deductions).
// Same approach as the monthly report (review/lib/pdf.ts): pdf-lib with Inter
// embedded, pure JS, no browser; what Inter can't draw is replaced by pdfSafe.
// No personal identification number is ever in it (none is stored).

import fontkit from "@pdf-lib/fontkit"
import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib"
import { formatMoney } from "@/modules/budget/lib/money"
import { INTER_BOLD, INTER_REGULAR } from "@/modules/review/fonts/inter"
import { pdfSafe } from "@/modules/review/lib/pdf"
import type { TaxYearDetail } from "../schema"
import { formatDay } from "./deadlines"
import { answerLabel, filingLabels, questions, statusLabels } from "./labels"
import { NOT_ADVICE } from "./path"
import { ruleById } from "./rules"
import type { YearMoney } from "./summary"

const A4 = { width: 595.28, height: 841.89 }
const MARGIN = 48
const WIDTH = A4.width - 2 * MARGIN
const INK = rgb(0.11, 0.1, 0.16)
const MUTED = rgb(0.42, 0.41, 0.5)
const ACCENT = rgb(0.31, 0.27, 0.9)
const RULE = rgb(0.88, 0.87, 0.93)
const WARN = rgb(0.62, 0.36, 0.02)

type Fonts = { regular: PDFFont; bold: PDFFont }
type TextOptions = { x?: number; size?: number; bold?: boolean; color?: ReturnType<typeof rgb>; width?: number }

class Writer {
  page!: PDFPage
  y = 0
  private readonly supported: Set<number>

  constructor(
    private readonly doc: PDFDocument,
    private readonly fonts: Fonts,
    private readonly footer: string,
  ) {
    this.supported = new Set(fonts.regular.getCharacterSet())
    this.newPage()
  }

  private newPage() {
    this.page = this.doc.addPage([A4.width, A4.height])
    this.page.drawText(this.safe(this.footer), { x: MARGIN, y: 28, size: 7.5, font: this.fonts.regular, color: MUTED })
    this.y = A4.height - MARGIN
  }

  safe(text: string) {
    return pdfSafe(text, this.supported)
  }

  need(height: number) {
    if (this.y - height < MARGIN + 8) this.newPage()
  }

  line(gap = 14) {
    this.y -= gap
  }

  private font(bold: boolean) {
    return bold ? this.fonts.bold : this.fonts.regular
  }

  /** One line, cut with "..." to fit. */
  text(text: string, { x = MARGIN, size = 10, bold = false, color = INK, width = WIDTH }: TextOptions = {}) {
    const font = this.font(bold)
    let t = this.safe(text)
    if (font.widthOfTextAtSize(t, size) > width) {
      while (t.length > 1 && font.widthOfTextAtSize(`${t}...`, size) > width) t = t.slice(0, -1)
      t = `${t.trimEnd()}...`
    }
    this.page.drawText(t, { x, y: this.y, size, font, color })
  }

  /** Wrapped over as many lines as it needs. */
  paragraph(text: string, { x = MARGIN, size = 9.5, bold = false, color = INK, width = WIDTH }: TextOptions = {}, gap = size + 3.5) {
    const font = this.font(bold)
    const lines: string[] = []
    // pdfSafe drops line breaks: keep the owner's paragraphs apart first.
    for (const para of text.split(/\r?\n/)) {
      let current = ""
      for (const word of this.safe(para).split(" ")) {
        const next = current ? `${current} ${word}` : word
        if (font.widthOfTextAtSize(next, size) <= width || !current) current = next
        else {
          lines.push(current)
          current = word
        }
      }
      if (current) lines.push(current)
    }
    for (const l of lines) {
      this.need(gap)
      this.page.drawText(l, { x, y: this.y, size, font, color })
      this.line(gap)
    }
  }

  right(text: string, xRight = A4.width - MARGIN, { size = 10, bold = false, color = INK }: TextOptions = {}) {
    const font = this.font(bold)
    const t = this.safe(text)
    this.page.drawText(t, { x: xRight - font.widthOfTextAtSize(t, size), y: this.y, size, font, color })
  }

  rule() {
    this.page.drawLine({ start: { x: MARGIN, y: this.y }, end: { x: A4.width - MARGIN, y: this.y }, thickness: 0.6, color: RULE })
  }

  section(title: string) {
    this.need(64)
    this.line(18)
    this.text(title.toUpperCase(), { size: 8.5, bold: true, color: ACCENT })
    this.line(8)
    this.rule()
    this.line(16)
  }

  /** "Label ........ value", value right-aligned. */
  row(label: string, value: string, { bold = false, labelWidth = 330 } = {}) {
    this.need(16)
    this.text(label, { bold, width: labelWidth })
    this.right(value, undefined, { bold })
    this.line(15)
  }
}

export type TaxPdfInput = { detail: TaxYearDetail; money: YearMoney | null; timezone: string }

export function taxPdfName(year: number) {
  return `tax-year-${year}.pdf`
}

/** The tax year as PDF bytes. `generatedAt` is printed in the footer. */
export async function renderTaxPdf({ detail, money, timezone }: TaxPdfInput, generatedAt = new Date()): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  doc.registerFontkit(fontkit)
  const fonts = {
    regular: await doc.embedFont(Buffer.from(INTER_REGULAR, "base64"), { subset: true }),
    bold: await doc.embedFont(Buffer.from(INTER_BOLD, "base64"), { subset: true }),
  }
  doc.setTitle(`Tax year ${detail.year}: checklist`)
  doc.setAuthor("anwar.os")
  doc.setCreator("anwar.os")
  doc.setProducer("anwar.os")
  doc.setCreationDate(generatedAt)
  doc.setModificationDate(generatedAt)

  const stamp = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: timezone }).format(generatedAt)
  const w = new Writer(doc, fonts, `anwar.os · tax year ${detail.year} · generated ${stamp} · a checklist, not tax advice`)

  w.text("TAX YEAR CHECKLIST", { size: 9, bold: true, color: ACCENT })
  w.line(26)
  w.text(`Income tax ${detail.year}`, { size: 24, bold: true })
  w.line(18)
  w.text(`Czech personal income tax, filed in ${detail.year + 1}. Prepared for a tax advisor.`, { color: MUTED })
  w.line(16)
  w.paragraph(NOT_ADVICE, { size: 9, color: MUTED })
  if (detail.rulesNote) w.paragraph(detail.rulesNote, { size: 9, color: WARN })

  w.section("Situation")
  for (const q of questions) {
    if (q.key === "sideJob" && detail.answers.employers !== "parallel") continue
    w.row(q.label, answerLabel(q.key, detail.answers[q.key]), { labelWidth: 300 })
  }
  w.row("Filing", filingLabels[detail.filing])
  w.line(4)
  w.paragraph(detail.verdict.title, { bold: true, size: 10.5 })
  for (const r of [...detail.verdict.reasons, ...detail.verdict.notes]) w.paragraph(`• ${r}`, { size: 9, x: MARGIN + 6, width: WIDTH - 6 })

  w.section("Deadlines")
  for (const d of detail.deadlines) {
    w.row(`${d.label}${d.id === detail.main ? " (this year's)" : ""}`, formatDay(d.day), { bold: d.id === detail.main })
    if (d.shiftedBecause) {
      w.need(14)
      w.text(`${d.shiftedBecause}: moved to the next working day.`, { size: 8.5, color: MUTED })
      w.line(13)
    }
  }
  w.paragraph("The tax is payable by the same day as the return is due (§ 135(3) daňového řádu).", { size: 8.5, color: MUTED })

  w.section(`Papers · ${detail.counts.ready} of ${detail.counts.total - detail.counts.notNeeded} in hand`)
  for (const item of detail.items) {
    w.need(30)
    w.text(item.title, { bold: true, width: 360 })
    w.right(statusLabels[item.status], undefined, { size: 9.5, color: item.status === "ready" ? INK : MUTED, bold: item.status === "ready" })
    w.line(13)
    if (item.czech) w.paragraph(item.czech, { size: 8.5, color: MUTED }, 11.5)
    if (item.note) w.paragraph(`Note: ${item.note}`, { size: 9 }, 12)
    if (item.files.length) w.paragraph(`Files: ${item.files.map((f) => f.name).join(", ")}`, { size: 9 }, 12)
    w.line(5)
  }

  if (money) {
    const fmt = (minor: number) => formatMoney(minor, money.currency)
    w.section(`From Budget · ${detail.year}`)
    w.paragraph("Recorded in the owner's budget app, transfers between own accounts left out. The employer's Potvrzení is what counts.", {
      size: 8.5,
      color: MUTED,
    })
    w.line(2)
    w.row("Money in, total", fmt(money.income.totalMinor), { bold: true })
    for (const c of money.income.byCategory.slice(0, 12)) w.row(`  ${c.label}`, fmt(c.minor))
    if (money.income.byTag.length) {
      w.need(30)
      w.line(4)
      w.text("By tag", { size: 8.5, bold: true, color: MUTED })
      w.line(14)
      for (const t of money.income.byTag.slice(0, 12)) w.row(`  ${t.label}`, fmt(t.minor))
    }
    for (const u of money.unconverted) w.row(`  In ${u.currency} (no exchange rate, not in the total)`, formatMoney(u.minor, u.currency))

    if (money.deductions.length) {
      w.section("Candidate deductions (tagged in Budget)")
      for (const g of money.deductions) {
        const rule = g.rule ? ruleById(g.rule) : null
        w.row(`${g.label} · ${g.includedCount} payment${g.includedCount === 1 ? "" : "s"}`, fmt(g.includedMinor), { bold: true })
        if (rule) w.paragraph(rule.detail, { size: 8.5, color: MUTED }, 11.5)
        for (const c of g.candidates.filter((c) => !c.excluded).slice(0, 40)) {
          w.need(14)
          w.text(`${formatDay(c.occurredOn)}  ${c.note || c.categoryName || "Payment"}`, { size: 9, x: MARGIN + 8, width: 330 })
          w.right(c.paidMinor === null ? formatMoney(-c.amountMinor, c.currency) : fmt(c.paidMinor), undefined, { size: 9 })
          w.line(12.5)
        }
        w.line(6)
      }
    }
    if (money.truncated) w.paragraph("Budget had more transactions than could be read for some month: the totals may be short.", { size: 8.5, color: WARN })
  }

  if (detail.notes) {
    w.section("Notes")
    w.paragraph(detail.notes)
  }

  return doc.save({ useObjectStreams: true })
}
