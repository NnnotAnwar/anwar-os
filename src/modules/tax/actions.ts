import "server-only"
import { and, asc, desc, eq, inArray, max, or, sql } from "drizzle-orm"
import { z } from "zod"
import { asViewer, requireViewer } from "@/core/auth"
import { defineAction } from "@/core/module"
import { hasModule, runModuleAction } from "@/core/module-actions"
import type { Tx } from "@/db"
import { filesFiles, taxItemFiles as f, taxItems as it, taxYears as y } from "@/db/schema"
import { foldAccents } from "@/lib/search-text"
import { foldedLike, likeContains } from "@/lib/sql-like"
import type { Overview, Transaction } from "@/modules/budget/schema"
import { formatIsoDate, wallClock } from "@/modules/calendar/lib/zoned"
import type { ItemsList } from "@/modules/maintenance/schema"
import { yearFolder } from "./files"
import { addablePapers, paperById, papers, suggestedPapers } from "./lib/checklist"
import { deadlinesFor, formatDay, mainDeadlineId, type Deadline } from "./lib/deadlines"
import { NOT_ADVICE, verdictFor, type Answers } from "./lib/path"
import { rules, rulesNote, RULES_CHECKED_ON, RULES_YEAR } from "./lib/rules"
import { deductionTags, summarize, type MoneyTransaction, type YearMoney } from "./lib/summary"
import {
  addItemInput,
  attachFilesInput,
  detachFileInput,
  excludeInput,
  itemIdInput,
  MAX_FILES_PER_ITEM,
  MAX_ITEMS,
  reminderInput,
  updateItemInput,
  updateYearInput,
  yearInput,
  type AttachedFile,
  type ItemCounts,
  type LinkedReminder,
  type Reminders,
  type ReminderKind,
  type TaxItem,
  type TaxYearDetail,
  type TaxYearSummary,
} from "./schema"

/** A message the UI can show as is (missing year, bad file…). */
export class TaxInputError extends Error {}

/** The Maintenance starter templates that remind about a tax year (maintenance/lib/templates.ts). */
export const REMINDER_TEMPLATES: Record<ReminderKind, string> = { return: "cz-tax-return", settlement: "cz-tax-settlement" }

const yearColumns = {
  id: y.id,
  year: y.year,
  employers: y.employers,
  sideJob: y.sideJob,
  declaration: y.declaration,
  otherIncome: y.otherIncome,
  foreignIncome: y.foreignIncome,
  filing: y.filing,
  excludedTransactions: y.excludedTransactions,
  notes: y.notes,
}
type YearRow = { [K in keyof typeof yearColumns]: (typeof y.$inferSelect)[K] }

const answersOf = (row: YearRow): Answers => ({
  employers: row.employers,
  sideJob: row.sideJob,
  declaration: row.declaration,
  otherIncome: row.otherIncome,
  foreignIncome: row.foreignIncome,
})

/** The viewer's calendar day: "today" depends on their zone, not the server's. */
export async function viewerToday() {
  // The session first: reading the clock before any request data breaks prerendering.
  const viewer = await requireViewer()
  const w = wallClock(new Date(), viewer.timezone)
  return formatIsoDate({ year: w.year, month: w.month, day: w.day })
}

async function findYear(tx: Tx, year: number): Promise<YearRow | null> {
  const [row] = await tx.select(yearColumns).from(y).where(eq(y.year, year))
  return row ?? null
}

async function requireYear(tx: Tx, year: number) {
  const row = await findYear(tx, year)
  if (!row) throw new TaxInputError(`There's no tax year ${year} yet. Start it first.`)
  return row
}

async function requireItem(tx: Tx, id: string) {
  const [row] = await tx.select({ id: it.id, yearId: it.yearId, kind: it.kind }).from(it).where(eq(it.id, id))
  if (!row) throw new TaxInputError("That paper isn't on the checklist anymore.")
  return row
}

async function attachedByItem(tx: Tx, itemIds: string[]) {
  const map = new Map<string, AttachedFile[]>()
  if (!itemIds.length) return map
  const rows = await tx
    .select({ itemId: f.itemId, id: filesFiles.id, name: filesFiles.name, size: filesFiles.sizeBytes, mime: filesFiles.mime })
    .from(f)
    .innerJoin(filesFiles, eq(filesFiles.id, f.fileId))
    .where(inArray(f.itemId, itemIds))
    .orderBy(asc(f.createdAt), asc(filesFiles.name))
  for (const r of rows) {
    const list = map.get(r.itemId) ?? []
    list.push({ id: r.id, name: r.name, size: Number(r.size), mime: r.mime })
    map.set(r.itemId, list)
  }
  return map
}

async function itemsOf(tx: Tx, yearId: string): Promise<TaxItem[]> {
  const rows = await tx
    .select({ id: it.id, kind: it.kind, title: it.title, status: it.status, note: it.note })
    .from(it)
    .where(eq(it.yearId, yearId))
    .orderBy(asc(it.position), asc(it.createdAt))
  const files = await attachedByItem(tx, rows.map((r) => r.id))
  return rows.map((r) => {
    const paper = paperById(r.kind)
    return {
      ...r,
      czech: paper?.czech ?? "",
      hint: paper?.hint ?? "",
      rule: paper?.rule ?? null,
      files: files.get(r.id) ?? [],
    }
  })
}

function countsOf(items: Pick<TaxItem, "status">[]): ItemCounts {
  const counts: ItemCounts = { total: items.length, ready: 0, requested: 0, missing: 0, notNeeded: 0 }
  for (const i of items) {
    if (i.status === "ready") counts.ready++
    else if (i.status === "requested") counts.requested++
    else if (i.status === "missing") counts.missing++
    else counts.notNeeded++
  }
  return counts
}

const settlementDay = (deadlines: Deadline[]) => formatDay(deadlines.find((d) => d.id === "settlement")!.day)

async function detail(tx: Tx, row: YearRow, today: string): Promise<TaxYearDetail> {
  const items = await itemsOf(tx, row.id)
  const deadlines = deadlinesFor(row.year)
  const answers = answersOf(row)
  const verdict = verdictFor(answers, settlementDay(deadlines))
  const have = items.map((i) => i.kind)
  const lite = (p: (typeof papers)[number]) => ({ id: p.id, title: p.title, czech: p.czech, hint: p.hint })
  return {
    id: row.id,
    year: row.year,
    today,
    answers,
    filing: row.filing,
    notes: row.notes,
    items,
    counts: countsOf(items),
    verdict,
    deadlines,
    main: mainDeadlineId(row.filing, verdict.kind),
    suggestions: suggestedPapers(answers, row.filing, have).map(lite),
    addable: addablePapers(have).map(lite),
    excludedCount: row.excludedTransactions.length,
    rulesNote: rulesNote(row.year),
    folderId: await yearFolder(tx, row.year, false),
  }
}

async function nextPosition(tx: Tx, yearId: string) {
  const [row] = await tx.select({ top: max(it.position) }).from(it).where(eq(it.yearId, yearId))
  return (row?.top ?? -1) + 1
}

function isViolation(error: unknown, code: string) {
  const e = error as { code?: string; cause?: { code?: string } }
  return e.code === code || e.cause?.code === code
}

async function getDetail(year: number) {
  const today = await viewerToday()
  return asViewer(async (tx) => {
    const row = await findYear(tx, year)
    return row ? detail(tx, row, today) : null
  })
}

// --- Budget (read-only, through its own actions) -------------------------------------------

const BUDGET_PAGE = 2000

/** The year's transactions from Budget: the whole year at once, or month by month when there are many. */
async function yearTransactions(year: number): Promise<{ rows: Transaction[]; truncated: boolean }> {
  const whole = await runModuleAction<Transaction[]>("budget", "listTransactions", { from: `${year}-01-01`, to: `${year}-12-31`, limit: BUDGET_PAGE })
  if (whole.length < BUDGET_PAGE) return { rows: whole, truncated: false }
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`)
  const rows: Transaction[] = []
  let truncated = false
  // Three at a time: each is its own transaction on the shared pool.
  for (let i = 0; i < months.length; i += 3) {
    const pages = await Promise.all(
      months.slice(i, i + 3).map((month) => runModuleAction<Transaction[]>("budget", "listTransactions", { month, limit: BUDGET_PAGE })),
    )
    for (const page of pages) {
      if (page.length >= BUDGET_PAGE) truncated = true
      rows.push(...page)
    }
  }
  return { rows, truncated }
}

export async function yearMoney(year: number): Promise<YearMoney | null> {
  if (!(await hasModule("budget"))) return null
  const excluded = await asViewer(async (tx) => (await findYear(tx, year))?.excludedTransactions ?? [])
  const [{ baseCurrency }, { rows, truncated }] = await Promise.all([
    runModuleAction<Overview>("budget", "overview", { month: `${year}-12` }),
    yearTransactions(year),
  ])
  return summarize(year, rows as MoneyTransaction[], baseCurrency, new Set(excluded), truncated)
}

// --- Maintenance reminders (reused, never duplicated) --------------------------------------

type MaintenanceTemplate = {
  id: string
  title: string
  category: string
  remindDays: number
  notes: string
  link: string
  schedule: { kind: "yearly"; month: number; day: number }
}

/** Which reminder this year needs, and the day it should be due. */
function wanted(row: YearRow) {
  const deadlines = deadlinesFor(row.year)
  const verdict = verdictFor(answersOf(row), settlementDay(deadlines))
  const main = mainDeadlineId(row.filing, verdict.kind)
  const day = (id: string) => deadlines.find((d) => d.id === id)!
  const returnId = row.filing === "paper" || row.filing === "advisor" ? row.filing : "electronic"
  return {
    which: (main === "settlement" ? "settlement" : "return") as ReminderKind,
    expected: { return: day(returnId), settlement: day("settlement") } satisfies Record<ReminderKind, Deadline>,
  }
}

export async function remindersFor(year: number): Promise<Reminders> {
  const row = await asViewer((tx) => findYear(tx, year))
  if (!row) throw new TaxInputError(`There's no tax year ${year} yet. Start it first.`)
  if (!(await hasModule("maintenance"))) return { available: false, linked: [], missing: null }
  const { items } = await runModuleAction<ItemsList>("maintenance", "list", { includeDone: false, limit: 500 })
  const want = wanted(row)
  const season = String(year + 1)
  const linked: LinkedReminder[] = []
  for (const which of ["return", "settlement"] as const) {
    for (const item of items.filter((i) => i.template === REMINDER_TEMPLATES[which])) {
      linked.push({
        which,
        id: item.id,
        title: item.title,
        dueOn: item.dueOn,
        href: `/app/maintenance/${item.id}`,
        expected: want.expected[which].day,
        sameSeason: item.dueOn.startsWith(season),
      })
    }
  }
  const has = linked.some((l) => l.which === want.which)
  return {
    available: true,
    linked,
    missing: has ? null : { which: want.which, label: want.expected[want.which].label, day: want.expected[want.which].day },
  }
}

/** Adds the Maintenance item (from its starter template) on this year's deadline; osbot sends its reminders. */
async function addReminder(year: number, which: ReminderKind) {
  if (!(await hasModule("maintenance"))) throw new TaxInputError("Maintenance isn't available.")
  const current = await remindersFor(year)
  const existing = current.linked.find((l) => l.which === which)
  if (existing) return { id: existing.id, href: existing.href }
  const row = (await asViewer((tx) => findYear(tx, year)))!
  const templates = await runModuleAction<MaintenanceTemplate[]>("maintenance", "templates", {})
  const template = templates.find((t) => t.id === REMINDER_TEMPLATES[which])
  if (!template) throw new TaxInputError("Maintenance has no tax template to add.")
  const due = wanted(row).expected[which]
  const [, month, day] = due.statutory.split("-").map(Number) as [number, number, number]
  const created = await runModuleAction<{ id: string }>("maintenance", "create", {
    title: template.title,
    category: template.category,
    // A yearly date on the statutory day (1 Apr / 1 May / 1 Jul / 15 Feb); this cycle on the shifted one.
    schedule: { kind: "yearly", month, day },
    dueOn: due.day,
    remindDays: template.remindDays,
    cost: null,
    link: template.link,
    notes: template.notes,
    template: template.id,
  })
  return { id: created.id, href: `/app/maintenance/${created.id}` }
}

// --- Actions ---------------------------------------------------------------------------------

export const actions = {
  listYears: defineAction({
    description:
      "The user's tax years (Czech personal income tax; a checklist, not tax advice), newest first: each with the filing method, the likely path from the answers (file = own return, settlement = employer's annual settlement, unsure, incomplete), how many checklist papers are ready / requested / missing / not needed, and the deadline that counts.",
    kind: "read",
    input: z.object({}),
    handler: async (): Promise<TaxYearSummary[]> =>
      asViewer(async (tx) => {
        const rows = await tx.select(yearColumns).from(y).orderBy(desc(y.year))
        if (!rows.length) return []
        const statuses = await tx.select({ yearId: it.yearId, status: it.status }).from(it).where(inArray(it.yearId, rows.map((r) => r.id)))
        return rows.map((row) => {
          const deadlines = deadlinesFor(row.year)
          const verdict = verdictFor(answersOf(row), settlementDay(deadlines))
          const main = mainDeadlineId(row.filing, verdict.kind)
          return {
            id: row.id,
            year: row.year,
            filing: row.filing,
            verdict: verdict.kind,
            counts: countsOf(statuses.filter((s) => s.yearId === row.id)),
            main: deadlines.find((d) => d.id === main)!,
          }
        })
      }),
  }),
  getYear: defineAction({
    description:
      "One tax year in full: the answers to the path questions (employers, side job taxed by withholding, signed prohlášení, other income over 20,000 CZK, foreign income), the verdict ('You probably need to file yourself' or 'Your employer's annual settlement may be enough') with reasons, the computed deadlines (settlement request, paper, electronic, advisor; moved to the next working day per § 33(4) daňového řádu), the checklist papers with status and attached Files, suggested papers, and notes. Null if the year hasn't been started.",
    kind: "read",
    input: yearInput,
    handler: ({ year }): Promise<TaxYearDetail | null> => getDetail(year),
  }),
  createYear: defineAction({
    description:
      "Start a tax year (the calendar year the income was earned; filed the year after) with the usual papers on its checklist. Returns the year; if it already exists it is returned unchanged.",
    kind: "write",
    input: yearInput,
    handler: async ({ year }): Promise<TaxYearDetail> => {
      const today = await viewerToday()
      return asViewer(async (tx) => {
        const existing = await findYear(tx, year)
        if (existing) return detail(tx, existing, today)
        await tx.insert(y).values({ year }).onConflictDoNothing()
        const row = (await findYear(tx, year))!
        const starters = papers.filter((p) => p.starter)
        if (!(await tx.select({ id: it.id }).from(it).where(eq(it.yearId, row.id)).limit(1)).length) {
          await tx.insert(it).values(starters.map((p, position) => ({ yearId: row.id, kind: p.id, title: p.title, position })))
        }
        return detail(tx, row, today)
      })
    },
  }),
  updateYear: defineAction({
    description:
      "Answer the path questions of a tax year (null clears an answer): employers one | sequential | parallel | unsure; sideJob (with parallel employers: was the second a small DPP taxed by the withholding tax) withholding | advances | unsure; declaration (signed prohlášení) yes | no | unsure; otherIncome (rent, freelance, investments, sales) none | small (≤ 20,000 CZK) | over | unsure; foreignIncome yes | no | unsure. Also the filing method (undecided, employer, paper, electronic, advisor) and notes. Never put personal ID numbers in notes.",
    kind: "write",
    input: updateYearInput,
    handler: async ({ year, ...fields }): Promise<TaxYearDetail> => {
      const today = await viewerToday()
      return asViewer(async (tx) => {
        const row = await requireYear(tx, year)
        const set: Partial<typeof y.$inferInsert> = {}
        for (const [key, value] of Object.entries(fields)) if (value !== undefined) Object.assign(set, { [key]: value })
        if (set.employers !== undefined && set.employers !== "parallel") set.sideJob = null
        if (Object.keys(set).length) await tx.update(y).set(set).where(eq(y.id, row.id))
        return detail(tx, (await findYear(tx, year))!, today)
      })
    },
  }),
  deleteYear: defineAction({
    description: "Permanently delete a tax year with its checklist. Attached files stay in Files; Budget and Maintenance aren't touched.",
    kind: "write",
    input: yearInput,
    handler: async ({ year }) =>
      asViewer(async (tx) => {
        const deleted = await tx.delete(y).where(eq(y.year, year)).returning({ id: y.id })
        return { deleted: deleted.length }
      }),
  }),
  addItem: defineAction({
    description:
      "Add a paper to a tax year's checklist: a library paper by kind (employer-income, declaration, settlement-request, pension, life-insurance, dip-care, donations, mortgage, children, spouse, other-income, foreign-income, advisor-poa, last-return; employer-income can repeat, one per employer, with a title like 'Potvrzení: Restaurant XY'), or kind 'custom' with a title.",
    kind: "write",
    input: addItemInput,
    handler: async ({ year, kind, title }): Promise<TaxItem> =>
      asViewer(async (tx) => {
        const row = await requireYear(tx, year)
        const paper = kind === "custom" ? null : paperById(kind)
        if (kind !== "custom" && !paper) throw new TaxInputError("Pick a paper from the list.")
        const items = await tx.select({ kind: it.kind }).from(it).where(eq(it.yearId, row.id))
        if (items.length >= MAX_ITEMS) throw new TaxInputError(`A year holds up to ${MAX_ITEMS} papers.`)
        if (paper && paper.id !== "employer-income" && items.some((i) => i.kind === paper.id)) throw new TaxInputError("That paper is on the list already.")
        const [made] = await tx
          .insert(it)
          .values({ yearId: row.id, kind, title: title ?? paper!.title, position: await nextPosition(tx, row.id) })
          .returning({ id: it.id })
        return (await itemsOf(tx, row.id)).find((i) => i.id === made!.id)!
      }),
  }),
  updateItem: defineAction({
    description: "Change a checklist paper: its status (missing, requested, ready, not_needed), note or title. Never put personal ID numbers in notes.",
    kind: "write",
    input: updateItemInput,
    handler: async ({ id, ...fields }): Promise<TaxItem> =>
      asViewer(async (tx) => {
        const item = await requireItem(tx, id)
        const set: Partial<typeof it.$inferInsert> = {}
        for (const [key, value] of Object.entries(fields)) if (value !== undefined) Object.assign(set, { [key]: value })
        if (Object.keys(set).length) await tx.update(it).set(set).where(eq(it.id, id))
        return (await itemsOf(tx, item.yearId)).find((i) => i.id === id)!
      }),
  }),
  deleteItem: defineAction({
    description: "Remove a paper from a tax year's checklist. Its attached files stay in Files.",
    kind: "write",
    input: itemIdInput,
    handler: async ({ id }) =>
      asViewer(async (tx) => {
        const deleted = await tx.delete(it).where(eq(it.id, id)).returning({ id: it.id })
        return { deleted: deleted.length }
      }),
  }),
  attachFiles: defineAction({
    description: "Attach Files items (scans, PDFs) to a checklist paper by their ids. They stay where they are in Files.",
    kind: "write",
    input: attachFilesInput,
    handler: async ({ id, fileIds }): Promise<TaxItem> =>
      asViewer(async (tx) => {
        const item = await requireItem(tx, id)
        const unique = [...new Set(fileIds)]
        // RLS shows only the viewer's own files; the insert policy checks it again.
        const found = await tx.select({ id: filesFiles.id }).from(filesFiles).where(inArray(filesFiles.id, unique))
        if (found.length !== unique.length) throw new TaxInputError("One of the files no longer exists. Pick it again.")
        // The page stops at MAX_FILES_PER_ITEM; the assistant and MCP come through here too.
        const linked = await tx.select({ fileId: f.fileId }).from(f).where(eq(f.itemId, id))
        const have = new Set(linked.map((l) => l.fileId))
        if (have.size + unique.filter((fileId) => !have.has(fileId)).length > MAX_FILES_PER_ITEM) {
          throw new TaxInputError(`A paper holds up to ${MAX_FILES_PER_ITEM} files. Detach some first.`)
        }
        await tx
          .insert(f)
          .values(unique.map((fileId) => ({ itemId: id, fileId })))
          .onConflictDoNothing({ target: [f.itemId, f.fileId] })
        return (await itemsOf(tx, item.yearId)).find((i) => i.id === id)!
      }),
  }),
  detachFile: defineAction({
    description: "Detach a file from a checklist paper. The file stays in Files.",
    kind: "write",
    input: detachFileInput,
    handler: async ({ id, fileId }): Promise<TaxItem> =>
      asViewer(async (tx) => {
        const item = await requireItem(tx, id)
        await tx.delete(f).where(and(eq(f.itemId, id), eq(f.fileId, fileId)))
        return (await itemsOf(tx, item.yearId)).find((i) => i.id === id)!
      }),
  }),
  money: defineAction({
    description:
      "A tax year's money from Budget (read-only): money in by account, category and tag (e.g. #salary, #tips) in the base currency, transfers left out; and candidate deductions: transactions tagged #tax-donation, #tax-pension, #tax-life-insurance, #tax-dip, #tax-care, #tax-mortgage (or any other #tax-… tag), totalled per tag, without the ones the user excluded. A summary for the checklist, not a tax calculation. Null without Budget. Amounts are minor units.",
    kind: "read",
    input: yearInput,
    handler: ({ year }): Promise<YearMoney | null> => yearMoney(year),
  }),
  setExcluded: defineAction({
    description: "Leave a Budget transaction out of (excluded: true) or back in (false) a tax year's candidate deductions. Budget itself isn't changed.",
    kind: "write",
    input: excludeInput,
    handler: async ({ year, transactionId, excluded }): Promise<{ excludedCount: number }> =>
      asViewer(async (tx) => {
        const row = await requireYear(tx, year)
        const list = excluded
          ? sql`case when ${transactionId}::uuid = any(${y.excludedTransactions}) then ${y.excludedTransactions} else array_append(${y.excludedTransactions}, ${transactionId}::uuid) end`
          : sql`array_remove(${y.excludedTransactions}, ${transactionId}::uuid)`
        try {
          const [updated] = await tx.update(y).set({ excludedTransactions: list }).where(eq(y.id, row.id)).returning({ list: y.excludedTransactions })
          return { excludedCount: updated!.list.length }
        } catch (error) {
          if (isViolation(error, "23514")) throw new TaxInputError("That's as many as can be left out. Include some again first.")
          throw error
        }
      }),
  }),
  deadlines: defineAction({
    description:
      "The deadlines for income earned in a year, computed (§ 136 and § 33(4) daňového řádu): ask the employer for the annual settlement (15 Feb), own return on paper (1 Apr), electronically (1 May), through a tax advisor (1 Jul); each moved to the next working day when it falls on a weekend or Czech public holiday. The tax is payable by the same day.",
    kind: "read",
    input: yearInput,
    handler: async ({ year }): Promise<Deadline[]> => deadlinesFor(year),
  }),
  rules: defineAction({
    description: `The rules the tax checklist uses (checked ${RULES_CHECKED_ON} for tax year ${RULES_YEAR}): credits and deductions with their 2026 figures, each 'verified' or 'check', with a source link; the library of checklist papers; and the Budget tags that mark candidate deductions. ${NOT_ADVICE}`,
    kind: "read",
    input: z.object({}),
    handler: async () => ({ year: RULES_YEAR, checkedOn: RULES_CHECKED_ON, rules, papers: papers.map((p) => ({ id: p.id, title: p.title, czech: p.czech, hint: p.hint, rule: p.rule, starter: p.starter })), tags: deductionTags }),
  }),
  reminders: defineAction({
    description:
      "The Maintenance items that remind about a tax year (the 'Tax return' or 'Ask for the annual tax settlement' chore; osbot sends their Telegram reminders), with the deadline each should be on; and the one the year's path still needs, if any.",
    kind: "read",
    input: yearInput,
    handler: ({ year }): Promise<Reminders> => remindersFor(year),
  }),
  addReminder: defineAction({
    description:
      "Add the Maintenance chore that reminds about a tax year: 'return' (Tax return, on the paper / electronic / advisor deadline per the filing method) or 'settlement' (ask the employer by 15 Feb). Does nothing when one exists already. osbot reminds in Telegram before it.",
    kind: "write",
    input: reminderInput,
    handler: ({ year, which }) => addReminder(year, which),
  }),
  syncReminder: defineAction({
    description: "Move a tax year's Maintenance reminder ('return' or 'settlement') to the deadline the year's filing method gives (e.g. 3 May 2027 instead of 1 May).",
    kind: "write",
    input: reminderInput,
    handler: async ({ year, which }) => {
      const current = await remindersFor(year)
      const item = current.linked.find((l) => l.which === which && l.sameSeason)
      if (!item) throw new TaxInputError("There's no reminder for that deadline in Maintenance.")
      if (item.dueOn !== item.expected) await runModuleAction("maintenance", "update", { id: item.id, dueOn: item.expected })
      return { id: item.id, href: item.href, dueOn: item.expected }
    },
  }),
}

/** Papers whose title, or library paper's Czech name, contains `query` (global search). */
export async function searchItems(query: string, limit: number) {
  const q = foldAccents(query).toLowerCase()
  const kinds = papers.filter((p) => foldAccents(p.czech).toLowerCase().includes(q)).map((p) => p.id)
  return asViewer((tx) =>
    tx
      .select({ id: it.id, title: it.title, kind: it.kind, status: it.status, year: y.year })
      .from(it)
      .innerJoin(y, eq(y.id, it.yearId))
      .where(or(foldedLike(it.title, likeContains(query)), kinds.length ? inArray(it.kind, kinds) : undefined))
      .orderBy(desc(y.year), asc(it.position))
      .limit(limit),
  )
}
