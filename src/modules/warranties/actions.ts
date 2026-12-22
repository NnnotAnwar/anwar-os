import "server-only"
import { and, asc, desc, eq, inArray, or, sql, type SQL } from "drizzle-orm"
import { z } from "zod"
import { asViewer, requireViewer } from "@/core/auth"
import { defineAction } from "@/core/module"
import { hasModule, runModuleAction } from "@/core/module-actions"
import type { Tx } from "@/db"
import { budgetTransactions, filesFiles, warrantiesClaims as c, warrantiesFiles as wf, warrantiesItems as w } from "@/db/schema"
import { foldedLike, likeContains } from "@/lib/sql-like"
import type { Transaction } from "@/modules/budget/schema"
import { formatDate, ownerClock } from "./lib/dates"
import { endsOnFor, periodLabel } from "./lib/period"
import { nextReminder } from "./lib/reminders"
import { byEnd, warrantyStatus } from "./lib/status"
import {
  addClaimInput,
  attachFilesInput,
  claimIdInput,
  createItemInput,
  detachFileInput,
  endingInput,
  itemIdInput,
  listItemsInput,
  recentExpensesInput,
  setFileKindInput,
  updateClaimInput,
  updateItemInput,
  type Claim,
  type ExpenseOption,
  type FileRef,
  type ItemsList,
  type LinkedFile,
  type Money,
  type PeriodInput,
  type WarrantyClaimOutcome,
  type WarrantyDetail,
  type WarrantyFileKind,
  type WarrantyItem,
} from "./schema"

/** A message the UI and the bots can show as is (missing purchase, bad dates…). */
export class WarrantyInputError extends Error {}

const columns = {
  id: w.id,
  name: w.name,
  shop: w.shop,
  purchasedOn: w.purchasedOn,
  priceMinor: w.priceMinor,
  currency: w.currency,
  warrantyMonths: w.warrantyMonths,
  endsOn: w.endsOn,
  serialNumber: w.serialNumber,
  notes: w.notes,
  budgetTransactionId: w.budgetTransactionId,
  remindersFrom: w.remindersFrom,
  createdAt: w.createdAt,
  updatedAt: w.updatedAt,
}

export type ItemRow = {
  id: string
  name: string
  shop: string
  purchasedOn: string
  priceMinor: number | null
  currency: string | null
  warrantyMonths: number | null
  endsOn: string
  serialNumber: string
  notes: string
  budgetTransactionId: string | null
  remindersFrom: string
  createdAt: Date
  updatedAt: Date
}

/** What a list row needs from the files and the claim log. */
type Extras = {
  receipt: FileRef | null
  fileCount: number
  claimCount: number
  latestClaim: { outcome: WarrantyClaimOutcome; claimedOn: string } | null
}

const noExtras: Extras = { receipt: null, fileCount: 0, claimCount: 0, latestClaim: null }

const moneyOf = (minor: number | null, currency: string | null): Money | null => (minor !== null && currency ? { minor, currency } : null)

export const budgetHref = (id: string, day: string) => `/app/budget/transactions?month=${day.slice(0, 7)}&edit=${id}`

export function toItem(row: ItemRow, today: string, extras: Extras = noExtras): WarrantyItem {
  return {
    id: row.id,
    name: row.name,
    shop: row.shop,
    purchasedOn: row.purchasedOn,
    price: moneyOf(row.priceMinor, row.currency),
    warrantyMonths: row.warrantyMonths,
    endsOn: row.endsOn,
    periodLabel: periodLabel(row.warrantyMonths),
    serialNumber: row.serialNumber,
    notes: row.notes,
    budgetTransactionId: row.budgetTransactionId,
    budgetHref: row.budgetTransactionId ? budgetHref(row.budgetTransactionId, row.purchasedOn) : null,
    status: warrantyStatus({ endsOn: row.endsOn, latestOutcome: extras.latestClaim?.outcome ?? null }, today),
    ...extras,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

/** The viewer's calendar day and clock: "today" depends on their zone, not the server's. */
export async function viewerClock() {
  // The session first: reading the clock before any request data breaks prerendering.
  const viewer = await requireViewer()
  return ownerClock(viewer.timezone, new Date())
}

async function viewerToday() {
  return (await viewerClock()).today
}

/** Each purchase's linked files (receipts first, then oldest first). */
async function linkedFiles(tx: Tx, ids: string[]): Promise<Map<string, LinkedFile[]>> {
  const map = new Map<string, LinkedFile[]>()
  if (!ids.length) return map
  const rows = await tx
    .select({ itemId: wf.itemId, id: filesFiles.id, name: filesFiles.name, mime: filesFiles.mime, size: filesFiles.sizeBytes, kind: wf.kind })
    .from(wf)
    .innerJoin(filesFiles, eq(filesFiles.id, wf.fileId))
    .where(inArray(wf.itemId, ids))
    .orderBy(sql`${wf.kind} <> 'receipt'`, asc(wf.createdAt), asc(filesFiles.name))
  for (const { itemId, ...file } of rows) {
    const list = map.get(itemId) ?? []
    list.push(file)
    map.set(itemId, list)
  }
  return map
}

/** Each purchase's claims, newest first. */
async function claimsOf(tx: Tx, ids: string[]): Promise<Map<string, Claim[]>> {
  const map = new Map<string, Claim[]>()
  if (!ids.length) return map
  const rows = await tx
    .select({ itemId: c.itemId, id: c.id, claimedOn: c.claimedOn, issue: c.issue, outcome: c.outcome, resolution: c.resolution, resolvedOn: c.resolvedOn })
    .from(c)
    .where(inArray(c.itemId, ids))
    .orderBy(desc(c.claimedOn), desc(c.createdAt))
  for (const { itemId, ...claim } of rows) {
    const list = map.get(itemId) ?? []
    list.push(claim)
    map.set(itemId, list)
  }
  return map
}

function extrasOf(files: LinkedFile[] = [], claims: Claim[] = []): Extras {
  const receipt = files.find((f) => f.kind === "receipt")
  const latest = claims[0]
  return {
    receipt: receipt ? { id: receipt.id, name: receipt.name, mime: receipt.mime } : null,
    fileCount: files.length,
    claimCount: claims.length,
    latestClaim: latest ? { outcome: latest.outcome, claimedOn: latest.claimedOn } : null,
  }
}

async function itemsOf(tx: Tx, rows: ItemRow[], today: string): Promise<WarrantyItem[]> {
  const ids = rows.map((r) => r.id)
  const [files, claims] = await Promise.all([linkedFiles(tx, ids), claimsOf(tx, ids)])
  return rows.map((r) => toItem(r, today, extrasOf(files.get(r.id), claims.get(r.id))))
}

async function findRow(tx: Tx, id: string): Promise<ItemRow | null> {
  const [row] = await tx.select(columns).from(w).where(eq(w.id, id))
  return row ?? null
}

async function requireRow(tx: Tx, id: string) {
  const row = await findRow(tx, id)
  if (!row) throw new WarrantyInputError("That purchase doesn't exist anymore.")
  return row
}

/** The linked Budget expense as a pick option, read through the budget module's own action. */
async function transactionOf(id: string | null): Promise<ExpenseOption | null> {
  if (!id || !(await hasModule("budget"))) return null
  const t = await runModuleAction<Transaction | null>("budget", "getTransaction", { id }).catch(() => null)
  return t ? toExpense(t) : null
}

const toExpense = (t: Transaction): ExpenseOption => ({
  id: t.id,
  occurredOn: t.occurredOn,
  amountMinor: Math.abs(t.amountMinor),
  currency: t.currency,
  note: t.note,
  categoryName: t.categoryName,
  accountName: t.accountName,
})

async function detail(tx: Tx, id: string, clock: { today: string; time: string }): Promise<Omit<WarrantyDetail, "transaction"> | null> {
  const row = await findRow(tx, id)
  if (!row) return null
  const [files, claims] = await Promise.all([linkedFiles(tx, [id]), claimsOf(tx, [id])])
  const item = toItem(row, clock.today, extrasOf(files.get(id), claims.get(id)))
  const next = nextReminder({ id, endsOn: row.endsOn, remindersFrom: row.remindersFrom, claimed: item.status.tone === "claimed" }, clock)
  return { ...item, today: clock.today, files: files.get(id) ?? [], claims: claims.get(id) ?? [], nextReminder: next }
}

async function fullDetail(id: string, clock: { today: string; time: string }): Promise<WarrantyDetail | null> {
  const found = await asViewer((tx) => detail(tx, id, clock))
  if (!found) return null
  return { ...found, transaction: await transactionOf(found.budgetTransactionId) }
}

/**
 * The Files items must be the viewer's own (RLS on files_files hides the rest),
 * the Budget transaction too: foreign-key checks bypass RLS, so a guessed id
 * would otherwise go through (the RLS policies refuse it as well).
 */
async function checkFiles(tx: Tx, fileIds: string[]) {
  const ids = [...new Set(fileIds)]
  if (!ids.length) return
  const found = await tx.select({ id: filesFiles.id }).from(filesFiles).where(inArray(filesFiles.id, ids))
  if (found.length !== ids.length) throw new WarrantyInputError("That file is no longer in Files. Pick it again.")
}

async function checkTransaction(tx: Tx, id: string | null | undefined) {
  if (!id) return
  const [found] = await tx.select({ id: budgetTransactions.id }).from(budgetTransactions).where(eq(budgetTransactions.id, id))
  if (!found) throw new WarrantyInputError("That Budget transaction doesn't exist anymore. Pick it again.")
}

function isCheckViolation(error: unknown) {
  const e = error as { code?: string; cause?: { code?: string } }
  return e.code === "23514" || e.cause?.code === "23514"
}

async function guarded<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (error) {
    if (isCheckViolation(error)) throw new WarrantyInputError("Check the dates and the price: something is out of range.")
    throw error
  }
}

/** The warranty columns for a purchase day and a period. */
function periodColumns(purchasedOn: string, period: PeriodInput) {
  if (period.kind === "months") return { warrantyMonths: period.months, endsOn: endsOnFor(purchasedOn, period.months) }
  if (period.endsOn < purchasedOn) throw new WarrantyInputError("The warranty can't end before the purchase.")
  return { warrantyMonths: null, endsOn: period.endsOn }
}

async function linkFiles(tx: Tx, itemId: string, links: { fileId: string; kind: WarrantyFileKind }[]) {
  if (!links.length) return
  await checkFiles(
    tx,
    links.map((l) => l.fileId),
  )
  await tx
    .insert(wf)
    .values(links.map((l) => ({ itemId, fileId: l.fileId, kind: l.kind })))
    .onConflictDoUpdate({ target: [wf.itemId, wf.fileId], set: { kind: sql`excluded.kind` } })
}

function matching(query: string): SQL {
  const q = likeContains(query)
  return or(foldedLike(w.name, q), foldedLike(w.shop, q), foldedLike(w.serialNumber, q), foldedLike(w.notes, q))!
}

/** Creates a purchase; shared by the app, MCP and the expense bot's "🛡 Add warranty". */
export async function createItem(input: z.infer<typeof createItemInput>): Promise<WarrantyDetail> {
  const clock = await viewerClock()
  const { period, price, files, budgetTransactionId, ...fields } = input
  const id = await asViewer(async (tx) => {
    await checkTransaction(tx, budgetTransactionId)
    return guarded(async () => {
      const [row] = await tx
        .insert(w)
        .values({
          ...fields,
          ...periodColumns(fields.purchasedOn, period),
          priceMinor: price?.minor ?? null,
          currency: price?.currency ?? null,
          budgetTransactionId,
          remindersFrom: clock.today,
        })
        .returning({ id: w.id })
      await linkFiles(tx, row!.id, files)
      return row!.id
    })
  })
  return (await fullDetail(id, clock))!
}

/** Purchases, optionally matching `query`, in the order of their view. */
export async function listItems({ query, view, limit }: z.infer<typeof listItemsInput>): Promise<ItemsList> {
  const today = await viewerToday()
  return asViewer(async (tx) => {
    const rows = await tx
      .select(columns)
      .from(w)
      .where(query ? matching(query) : undefined)
      .orderBy(asc(w.endsOn), asc(w.name))
      .limit(limit)
    const all = await itemsOf(tx, rows, today)
    const active = all.filter((i) => i.status.active).sort(byEnd)
    const expired = all.filter((i) => !i.status.active).sort((a, b) => byEnd(b, a))
    const items = view === "active" ? active : view === "expired" ? expired : [...active, ...expired]
    return { today, items }
  })
}

export const actions = {
  list: defineAction({
    description:
      "The user's purchases under warranty: name, shop, purchase date, price, warranty length and the last covered day (endsOn), status (under warranty, ending soon within 30 days, expired, or claimed: a claim open or the item replaced / refunded), the receipt (a Files item) and the claim count. view: active (soonest end first), expired (latest first) or all; optional text in the name, shop, serial number or notes.",
    kind: "read",
    input: listItemsInput,
    handler: (input): Promise<ItemsList> => listItems(input),
  }),
  get: defineAction({
    description:
      "One purchase under warranty with its dates, status, linked files (receipt, invoice, warranty card, manual), the claim log, the next Telegram reminder and the Budget transaction it was paid with. Null if it doesn't exist.",
    kind: "read",
    input: itemIdInput,
    handler: async ({ id }): Promise<WarrantyDetail | null> => fullDetail(id, await viewerClock()),
  }),
  ending: defineAction({
    description: "Purchases whose warranty ends within the next `days` days (default 30), soonest first; claimed and expired ones are left out.",
    kind: "read",
    input: endingInput,
    handler: async ({ days }): Promise<ItemsList> => {
      const today = await viewerToday()
      return asViewer(async (tx) => {
        const rows = await tx
          .select(columns)
          .from(w)
          .where(and(sql`${w.endsOn} >= ${today}::date`, sql`${w.endsOn} <= ${today}::date + ${days}::int`))
          .orderBy(asc(w.endsOn), asc(w.name))
        const items = (await itemsOf(tx, rows, today)).filter((i) => i.status.tone !== "claimed")
        return { today, items }
      })
    },
  }),
  findReceipt: defineAction({
    description:
      "Where's the receipt? Purchases whose name, shop, serial number or notes contain the text, each with its receipt (a Files item id and name; null when none is linked) and when its warranty ends.",
    kind: "read",
    input: z.object({ query: z.string().trim().min(1).max(100) }),
    handler: async ({ query }) => {
      const { items } = await listItems({ query, view: "all", limit: 20 })
      return items.map((i) => ({ id: i.id, name: i.name, shop: i.shop, purchasedOn: i.purchasedOn, endsOn: i.endsOn, status: i.status.label, receipt: i.receipt }))
    },
  }),
  create: defineAction({
    description:
      "Add a purchase under warranty: its name, the shop, the purchase date (YYYY-MM-DD), the price {minor, currency}, how long it's covered ({kind: 'months', months}, default 24 months, the Czech statutory period; or {kind: 'until', endsOn}), a serial number, notes, the Budget transaction it was paid with (budgetTransactionId) and Files items to link ({fileId, kind: receipt | invoice | warranty | manual | other}). osbot reminds in Telegram 30 and 7 days before it ends.",
    kind: "write",
    input: createItemInput,
    handler: (input) => createItem(input),
  }),
  update: defineAction({
    description:
      "Change a purchase under warranty: only the fields given change. A new purchase date moves the end date along when the warranty is a length in months; a new end date restarts its Telegram reminders. budgetTransactionId null unlinks the transaction.",
    kind: "write",
    input: updateItemInput,
    handler: async ({ id, period, price, budgetTransactionId, purchasedOn, ...fields }): Promise<WarrantyDetail> => {
      const clock = await viewerClock()
      await asViewer(async (tx) => {
        const current = await requireRow(tx, id)
        const set: Partial<typeof w.$inferInsert> = {}
        for (const [key, value] of Object.entries(fields)) if (value !== undefined) Object.assign(set, { [key]: value })
        if (price !== undefined) {
          set.priceMinor = price?.minor ?? null
          set.currency = price?.currency ?? null
        }
        if (budgetTransactionId !== undefined) {
          await checkTransaction(tx, budgetTransactionId)
          set.budgetTransactionId = budgetTransactionId
        }
        const day = purchasedOn ?? current.purchasedOn
        if (purchasedOn !== undefined) set.purchasedOn = purchasedOn
        const nextPeriod: PeriodInput | null =
          period ?? (purchasedOn !== undefined && current.warrantyMonths !== null ? { kind: "months", months: current.warrantyMonths } : null)
        if (nextPeriod) Object.assign(set, periodColumns(day, nextPeriod))
        else if (day > current.endsOn) throw new WarrantyInputError("The warranty can't end before the purchase.")
        if (set.endsOn !== undefined && set.endsOn !== current.endsOn) set.remindersFrom = clock.today
        await guarded(async () => {
          if (Object.keys(set).length) await tx.update(w).set(set).where(eq(w.id, id))
        })
      })
      return (await fullDetail(id, clock))!
    },
  }),
  delete: defineAction({
    description: "Permanently delete a purchase, its file links and its claim log. The files stay in Files; the expense stays in Budget.",
    kind: "write",
    input: itemIdInput,
    handler: async ({ id }) =>
      asViewer(async (tx) => {
        const deleted = await tx.delete(w).where(eq(w.id, id)).returning({ id: w.id })
        return { deleted: deleted.length }
      }),
  }),
  attachFiles: defineAction({
    description: "Link Files items to a purchase ({fileId, kind: receipt | invoice | warranty | manual | other}); linking one again changes its kind.",
    kind: "write",
    input: attachFilesInput,
    handler: async ({ id, files }): Promise<LinkedFile[]> => {
      return asViewer(async (tx) => {
        await requireRow(tx, id)
        await linkFiles(tx, id, files)
        return (await linkedFiles(tx, [id])).get(id) ?? []
      })
    },
  }),
  detachFile: defineAction({
    description: "Unlink a file from a purchase. The file stays in Files.",
    kind: "write",
    input: detachFileInput,
    handler: async ({ id, fileId }) =>
      asViewer(async (tx) => {
        const deleted = await tx
          .delete(wf)
          .where(and(eq(wf.itemId, id), eq(wf.fileId, fileId)))
          .returning({ fileId: wf.fileId })
        return { detached: deleted.length }
      }),
  }),
  setFileKind: defineAction({
    description: "Mark a linked file as the receipt, an invoice, the warranty card, the manual or other.",
    kind: "write",
    input: setFileKindInput,
    handler: async ({ id, fileId, kind }) =>
      asViewer(async (tx) => {
        const updated = await tx
          .update(wf)
          .set({ kind })
          .where(and(eq(wf.itemId, id), eq(wf.fileId, fileId)))
          .returning({ fileId: wf.fileId })
        if (!updated.length) throw new WarrantyInputError("That file isn't linked anymore.")
        return { kind }
      }),
  }),
  addClaim: defineAction({
    description:
      "Log a warranty claim on a purchase: the day it was claimed, what happened (issue), and its outcome (open while the shop has it; repaired, replaced, refunded or rejected once settled) with what the shop said or did (resolution). An open claim, a replacement or a refund marks the purchase as claimed (no more reminders).",
    kind: "write",
    input: addClaimInput,
    handler: async ({ id, resolvedOn, ...claim }): Promise<WarrantyDetail> => {
      const clock = await viewerClock()
      if (claim.claimedOn > clock.today) throw new WarrantyInputError("A claim can't be in the future.")
      await asViewer(async (tx) => {
        await requireRow(tx, id)
        const resolved = claim.outcome === "open" ? null : resolvedOn === undefined ? clock.today : resolvedOn
        if (resolved && resolved < claim.claimedOn) throw new WarrantyInputError("It can't be settled before it was claimed.")
        await guarded(() => tx.insert(c).values({ itemId: id, ...claim, resolvedOn: resolved }))
      })
      return (await fullDetail(id, clock))!
    },
  }),
  updateClaim: defineAction({
    description: "Change a warranty claim: only the fields given change. Settling an open one (a new outcome) dates it today unless resolvedOn is given.",
    kind: "write",
    input: updateClaimInput,
    handler: async ({ claimId, ...fields }): Promise<WarrantyDetail> => {
      const clock = await viewerClock()
      const itemId = await asViewer(async (tx) => {
        const [current] = await tx.select({ itemId: c.itemId, outcome: c.outcome, claimedOn: c.claimedOn, resolvedOn: c.resolvedOn }).from(c).where(eq(c.id, claimId))
        if (!current) throw new WarrantyInputError("That claim is already gone.")
        const set: Partial<typeof c.$inferInsert> = {}
        for (const [key, value] of Object.entries(fields)) if (value !== undefined) Object.assign(set, { [key]: value })
        const outcome = fields.outcome ?? current.outcome
        if (outcome === "open") set.resolvedOn = null
        else if (fields.resolvedOn === undefined && !current.resolvedOn) set.resolvedOn = clock.today
        const claimedOn = fields.claimedOn ?? current.claimedOn
        if (claimedOn > clock.today) throw new WarrantyInputError("A claim can't be in the future.")
        const resolved = set.resolvedOn !== undefined ? set.resolvedOn : current.resolvedOn
        if (resolved && resolved < claimedOn) throw new WarrantyInputError("It can't be settled before it was claimed.")
        await guarded(async () => {
          if (Object.keys(set).length) await tx.update(c).set(set).where(eq(c.id, claimId))
        })
        return current.itemId
      })
      return (await fullDetail(itemId, clock))!
    },
  }),
  deleteClaim: defineAction({
    description: "Permanently delete one entry of a purchase's claim log.",
    kind: "write",
    input: claimIdInput,
    handler: async ({ claimId }) =>
      asViewer(async (tx) => {
        const deleted = await tx.delete(c).where(eq(c.id, claimId)).returning({ id: c.id })
        return { deleted: deleted.length }
      }),
  }),
  recentExpenses: defineAction({
    description:
      "Recent expenses from Budget (newest first, through the budget module's own list), to link a purchase to the transaction it was paid with. Optionally filtered by text in the note, category or tags. Empty without Budget.",
    kind: "read",
    input: recentExpensesInput,
    handler: async ({ query, limit }): Promise<ExpenseOption[]> => {
      if (!(await hasModule("budget"))) return []
      const rows = await runModuleAction<Transaction[]>("budget", "listTransactions", { query: query || undefined, limit: Math.min(limit * 3, 300) })
      return rows
        .filter((t) => t.amountMinor < 0 && !t.transferId)
        .slice(0, limit)
        .map(toExpense)
    },
  }),
}

/** "Until 14 Jan 2027", for the bots. */
export const untilLabel = (endsOn: string) => formatDate(endsOn)

export { columns as itemColumns, itemsOf, transactionOf }
