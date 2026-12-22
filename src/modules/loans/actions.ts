import "server-only"
import { and, asc, eq, inArray, ne, or, type SQL } from "drizzle-orm"
import { z } from "zod"
import { asViewer, requireViewer } from "@/core/auth"
import { defineAction } from "@/core/module"
import { hasModule, runModuleAction } from "@/core/module-actions"
import type { Tx } from "@/db"
import { budgetTransactions, filesFiles, loansLoans as l, peoplePeople } from "@/db/schema"
import { foldedLike, likeContains } from "@/lib/sql-like"
import type { Account } from "@/modules/budget/schema"
import { LoanInputError } from "./errors"
import { addDaysIso, ownerClock } from "./lib/dates"
import { parseLoanText } from "./lib/parse"
import { firstRemindOn, nextReminder } from "./lib/reminders"
import { byUrgency, loanState } from "./lib/status"
import { balances } from "./lib/totals"
import {
  closeInput,
  createLoanInput,
  forPersonInput,
  listLoansInput,
  loanIdInput,
  loanTitle,
  logInBudgetInput,
  quickAddInput,
  snoozeInput,
  updateLoanInput,
  type LoanDetail,
  type LoanItem,
  type LoansList,
  type PersonLoans,
} from "./schema"

export { LoanInputError }

const NO_SUCH_LOAN = "That entry isn't there anymore."

const columns = {
  id: l.id,
  direction: l.direction,
  what: l.what,
  amountMinor: l.amountMinor,
  currency: l.currency,
  personId: l.personId,
  personName: peoplePeople.name,
  name: l.name,
  startedOn: l.startedOn,
  expectedOn: l.expectedOn,
  remindOn: l.remindOn,
  remindersFrom: l.remindersFrom,
  note: l.note,
  photoFileId: l.photoFileId,
  status: l.status,
  closedOn: l.closedOn,
  budgetTransactionId: l.budgetTransactionId,
  returnTransactionId: l.returnTransactionId,
  createdAt: l.createdAt,
  updatedAt: l.updatedAt,
}

type LoanRow = {
  id: string
  direction: LoanItem["direction"]
  what: string
  amountMinor: number | null
  currency: string | null
  personId: string | null
  personName: string | null
  name: string
  startedOn: string
  expectedOn: string | null
  remindOn: string
  remindersFrom: string
  note: string
  photoFileId: string | null
  status: LoanItem["status"]
  closedOn: string | null
  budgetTransactionId: string | null
  returnTransactionId: string | null
  createdAt: Date
  updatedAt: Date
}

const budgetHref = (id: string, day: string) => `/app/budget/transactions?month=${day.slice(0, 7)}&edit=${id}`

export function toItem(row: LoanRow, today: string): LoanItem {
  const amount = row.amountMinor !== null && row.currency ? { minor: row.amountMinor, currency: row.currency } : null
  return {
    id: row.id,
    direction: row.direction,
    what: row.what,
    amount,
    title: loanTitle({ what: row.what, amount }),
    personId: row.personId,
    name: row.personName ?? row.name,
    startedOn: row.startedOn,
    expectedOn: row.expectedOn,
    remindOn: row.remindOn,
    note: row.note,
    photoFileId: row.photoFileId,
    status: row.status,
    closedOn: row.closedOn,
    state: loanState(row, today),
    budget: {
      handover: row.budgetTransactionId ? budgetHref(row.budgetTransactionId, row.startedOn) : null,
      return: row.returnTransactionId ? budgetHref(row.returnTransactionId, row.closedOn ?? row.startedOn) : null,
    },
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

const select = (tx: Tx) => tx.select(columns).from(l).leftJoin(peoplePeople, eq(peoplePeople.id, l.personId))

async function findRow(tx: Tx, id: string): Promise<LoanRow | null> {
  const [row] = await select(tx).where(eq(l.id, id))
  return (row as LoanRow | undefined) ?? null
}

async function requireRow(tx: Tx, id: string) {
  const row = await findRow(tx, id)
  if (!row) throw new LoanInputError(NO_SUCH_LOAN)
  return row
}

/** Every open loan (osbot's reminders and lines; RLS scopes it to the viewer). */
export async function openRows(tx: Tx) {
  return (await select(tx).where(eq(l.status, "out")).orderBy(asc(l.remindOn))) as LoanRow[]
}

function sorted(items: LoanItem[]) {
  return items.sort(byUrgency)
}

/** What, who (as typed or the linked person) and the note contain the text. */
function matching(query: string) {
  const like = likeContains(query)
  return or(foldedLike(l.what, like), foldedLike(l.name, like), foldedLike(peoplePeople.name, like), foldedLike(l.note, like))!
}

/**
 * The row with its Budget links only where the transaction is still there: one
 * deleted in Budget is no longer "logged", so it can be logged again.
 */
async function withLiveTransactions(tx: Tx, row: LoanRow): Promise<LoanRow> {
  const ids = [row.budgetTransactionId, row.returnTransactionId].filter((x): x is string => x !== null)
  if (!ids.length) return row
  const found = await tx.select({ id: budgetTransactions.id }).from(budgetTransactions).where(inArray(budgetTransactions.id, ids))
  const live = new Set(found.map((x) => x.id))
  const keep = (id: string | null) => (id && live.has(id) ? id : null)
  return { ...row, budgetTransactionId: keep(row.budgetTransactionId), returnTransactionId: keep(row.returnTransactionId) }
}

async function detail(tx: Tx, id: string, clock: { today: string; time: string }): Promise<LoanDetail | null> {
  const found = await findRow(tx, id)
  if (!found) return null
  const row = await withLiveTransactions(tx, found)
  return {
    ...toItem(row, clock.today),
    today: clock.today,
    nextReminder: nextReminder(row, clock),
    budgetAvailable: await hasModule("budget"),
  }
}

/** The person must be one of the viewer's own; returns their name. */
async function personName(tx: Tx, personId: string) {
  const [person] = await tx.select({ name: peoplePeople.name }).from(peoplePeople).where(eq(peoplePeople.id, personId))
  if (!person) throw new LoanInputError("That person isn't in People anymore.")
  return person.name
}

/** The photo must be one of the viewer's own image files. */
async function checkPhoto(tx: Tx, fileId: string | null | undefined) {
  if (!fileId) return
  const [file] = await tx.select({ mime: filesFiles.mime }).from(filesFiles).where(eq(filesFiles.id, fileId))
  if (!file) throw new LoanInputError("That photo no longer exists. Pick it again.")
  if (!file.mime.startsWith("image/") || file.mime === "image/svg+xml") throw new LoanInputError("The photo needs to be a picture (JPEG, PNG, WebP).")
}

/** Adds `name` to People through the People module's own action; returns the new person's id. */
async function addPerson(name: string): Promise<string> {
  if (!(await hasModule("people"))) throw new LoanInputError("People isn't available.")
  const person = await runModuleAction<{ id: string }>("people", "create", { name })
  return person.id
}

function isCheckViolation(error: unknown) {
  const e = error as { code?: string; cause?: { code?: string } }
  return e.code === "23514" || e.cause?.code === "23514"
}

async function guarded<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (error) {
    if (isCheckViolation(error)) throw new LoanInputError("Check the dates and the amount: something is out of range or out of order.")
    throw error
  }
}

async function close(id: string, status: "returned" | "written_off", on: string | undefined): Promise<LoanDetail> {
  const clock = await viewerClock()
  const day = on ?? clock.today
  if (day > clock.today) throw new LoanInputError("That day is still to come.")
  return asViewer(async (tx) => {
    const row = await requireRow(tx, id)
    if (day < row.startedOn) throw new LoanInputError("That's before it changed hands.")
    await tx.update(l).set({ status, closedOn: day }).where(eq(l.id, id))
    return (await detail(tx, id, clock))!
  })
}

/** Remind again in `days` days. Shared by the app and osbot (⏰ 1 week). */
export async function snoozeLoan({ id, days }: z.infer<typeof snoozeInput>) {
  const clock = await viewerClock()
  const until = addDaysIso(clock.today, days)
  return asViewer(async (tx) => {
    const row = await requireRow(tx, id)
    if (row.status !== "out") throw new LoanInputError("That one is already closed.")
    await tx.update(l).set({ remindOn: until, remindersFrom: clock.today }).where(eq(l.id, id))
    return (await detail(tx, id, clock))!
  })
}

/**
 * Records the money in Budget through the budget module's own
 * createTransaction, on the first open account in its currency, tagged
 * "loan": the handover on the day it changed hands (lent = out, borrowed =
 * in) or the return on the day it came back (the other way round).
 */
async function recordInBudget(row: LoanRow, which: "handover" | "return"): Promise<{ id: string; href: string }> {
  if (!(await hasModule("budget"))) throw new LoanInputError("Budget isn't available.")
  if (row.amountMinor === null || !row.currency) throw new LoanInputError("Only money can be logged in Budget.")
  if (which === "return" && row.status !== "returned") throw new LoanInputError("Mark it returned first.")
  const accounts = await runModuleAction<Account[]>("budget", "listAccounts", {})
  const account = accounts.find((a) => a.currency === row.currency && !a.archived)
  if (!account) throw new LoanInputError(`There's no ${row.currency} account in Budget to log it on. Add one first.`)
  const who = row.personName ?? row.name
  const lent = row.direction === "lent"
  const outgoing = which === "handover" ? lent : !lent
  const label =
    which === "handover" ? (lent ? `Lent to ${who}` : `Borrowed from ${who}`) : lent ? `${who} paid back` : `Paid back ${who}`
  const day = which === "handover" ? row.startedOn : row.closedOn!
  const { id } = await runModuleAction<{ id: string }>("budget", "createTransaction", {
    accountId: account.id,
    amountMinor: outgoing ? -row.amountMinor : row.amountMinor,
    occurredOn: day,
    note: [label, row.what].filter(Boolean).join(": ").slice(0, 500),
    tags: ["loan"],
  })
  return { id, href: budgetHref(id, day) }
}

/** Saves a parsed one-liner (osbot's /lent and /borrowed, its Save buttons). */
export async function quickAdd({ direction, text }: z.infer<typeof quickAddInput>): Promise<LoanDetail> {
  const people = await asViewer((tx) => tx.select({ id: peoplePeople.id, name: peoplePeople.name }).from(peoplePeople))
  const parsed = parseLoanText(text, people)
  if (!parsed.ok) throw new LoanInputError(parsed.error)
  const { personId, name, what, money, note } = parsed.loan
  return actions.create.handler(createLoanInput.parse({ direction, personId, name, what, amount: money, note }))
}

export const actions = {
  list: defineAction({
    description:
      "The user's Lent & borrowed list: things and money lent to people or borrowed from them. Each entry: direction (lent | borrowed), what (the thing, or what the money was for), amount {minor, currency} for money, who (a People person or a name), the day it changed hands, the agreed return day, when osbot reminds, status (out | returned | written_off) and whether it's overdue. view: lent / borrowed (still out) or returned (history); optionally one person or text. Also the open money per person (balances: netMinor > 0 = they owe the user).",
    kind: "read",
    input: listLoansInput,
    handler: async ({ view, personId, query, limit }): Promise<LoansList> => {
      const { today } = await viewerClock()
      return asViewer(async (tx) => {
        const where: SQL[] = []
        if (view === "lent" || view === "borrowed") where.push(eq(l.direction, view), eq(l.status, "out"))
        if (view === "returned") where.push(ne(l.status, "out"))
        if (personId) where.push(eq(l.personId, personId))
        if (query) where.push(matching(query))
        const rows = (await select(tx)
          .where(where.length ? and(...where) : undefined)
          .orderBy(asc(l.remindOn))
          .limit(limit)) as LoanRow[]
        const loans = sorted(rows.map((r) => toItem(r, today)))
        return { today, loans, balances: balances(loans) }
      })
    },
  }),
  get: defineAction({
    description: "One Lent & borrowed entry with everything: who, what or how much, dates, status, the next Telegram reminder and its Budget links. Null if it doesn't exist.",
    kind: "read",
    input: loanIdInput,
    handler: async ({ id }): Promise<LoanDetail | null> => {
      const clock = await viewerClock()
      return asViewer((tx) => detail(tx, id, clock))
    },
  }),
  forPerson: defineAction({
    description: "What's still out with one People person (lent to them or borrowed from them), most urgent first, and the money between you per currency.",
    kind: "read",
    input: forPersonInput,
    handler: async ({ personId }): Promise<PersonLoans> => {
      const { today } = await viewerClock()
      const rows = (await asViewer((tx) => select(tx).where(and(eq(l.personId, personId), eq(l.status, "out"))))) as LoanRow[]
      const open = sorted(rows.map((r) => toItem(r, today)))
      return { today, open, balances: balances(open) }
    },
  }),
  create: defineAction({
    description:
      "Record something lent or borrowed: direction (lent | borrowed), what (\"drill\", \"book 'Piranesi'\", or what money was for) and/or amount {minor, currency}, who (personId of a People person, or a name; addToPeople also adds the name to People), the day it changed hands (default today), the agreed return day (expectedOn) or remind after N days (default 14), a note and a photo (an image file id from Files). osbot reminds at 10:00 on the return or reminder day.",
    kind: "write",
    input: createLoanInput,
    handler: async ({ personId, name, addToPeople, startedOn, expectedOn, remindAfterDays, amount, ...fields }): Promise<LoanDetail> => {
      const clock = await viewerClock()
      const started = startedOn ?? clock.today
      if (started > clock.today) throw new LoanInputError("It can't change hands in the future: pick today or an earlier day.")
      if (expectedOn && expectedOn < started) throw new LoanInputError("The return day is before it changed hands.")
      let person = personId
      if (!person && addToPeople && name) person = await addPerson(name)
      return asViewer(async (tx) => {
        // Also checks the person is the viewer's own.
        const linked = person ? await personName(tx, person) : null
        const who = name ?? linked
        await checkPhoto(tx, fields.photoFileId)
        return guarded(async () => {
          const [row] = await tx
            .insert(l)
            .values({
              ...fields,
              amountMinor: amount?.minor ?? null,
              currency: amount?.currency ?? null,
              personId: person,
              name: who!,
              startedOn: started,
              expectedOn,
              remindOn: firstRemindOn(started, expectedOn, remindAfterDays),
              remindersFrom: clock.today,
            })
            .returning({ id: l.id })
          return (await detail(tx, row!.id, clock))!
        })
      })
    },
  }),
  quickAdd: defineAction({
    description:
      "Record a loan from one line, the way it would be said: who first, then the thing or the amount (\"Petr drill\", \"Anna 500 czk\", \"дал Пете дрель\"). The name is matched against People (else kept as typed); an amount with a currency becomes money. Reminds after 14 days.",
    kind: "write",
    input: quickAddInput,
    handler: (input) => quickAdd(input),
  }),
  update: defineAction({
    description:
      "Change a Lent & borrowed entry: only the fields given change. A new return day sets the reminder to it; a new remindOn moves the reminder (both restart it from today). personId null unlinks the person (the name stays).",
    kind: "write",
    input: updateLoanInput,
    handler: async ({ id, amount, personId, expectedOn, remindOn, ...fields }): Promise<LoanDetail> => {
      const clock = await viewerClock()
      return asViewer(async (tx) => {
        const current = await requireRow(tx, id)
        const set: Partial<typeof l.$inferInsert> = {}
        for (const [key, value] of Object.entries(fields)) if (value !== undefined) Object.assign(set, { [key]: value })
        if (fields.startedOn && fields.startedOn > clock.today) throw new LoanInputError("It can't change hands in the future.")
        if (amount !== undefined) {
          set.amountMinor = amount?.minor ?? null
          set.currency = amount?.currency ?? null
        }
        if (personId !== undefined) {
          set.personId = personId
          const linked = personId ? await personName(tx, personId) : null
          if (linked && fields.name === undefined) set.name = linked
        }
        if (fields.photoFileId) await checkPhoto(tx, fields.photoFileId)
        let remind = remindOn
        if (expectedOn !== undefined && expectedOn !== current.expectedOn) {
          set.expectedOn = expectedOn
          if (expectedOn && remind === undefined) remind = expectedOn
        }
        if (remind !== undefined && remind !== current.remindOn) {
          set.remindOn = remind
          set.remindersFrom = clock.today
        }
        await guarded(async () => {
          if (Object.keys(set).length) await tx.update(l).set(set).where(eq(l.id, id))
        })
        return (await detail(tx, id, clock))!
      })
    },
  }),
  returned: defineAction({
    description: "Mark a Lent & borrowed entry as returned (on `on`, default today): it moves to the history and osbot stops reminding.",
    kind: "write",
    input: closeInput,
    handler: ({ id, on }) => close(id, "returned", on),
  }),
  writeOff: defineAction({
    description: "Write off a Lent & borrowed entry (it isn't coming back, or it was forgiven), on `on` (default today). It moves to the history.",
    kind: "write",
    input: closeInput,
    handler: ({ id, on }) => close(id, "written_off", on),
  }),
  reopen: defineAction({
    description: "Put a returned or written-off entry back as still out (undo of Returned / Written off).",
    kind: "write",
    input: loanIdInput,
    handler: async ({ id }): Promise<LoanDetail> => {
      const clock = await viewerClock()
      return asViewer(async (tx) => {
        await requireRow(tx, id)
        await tx.update(l).set({ status: "out", closedOn: null }).where(eq(l.id, id))
        return (await detail(tx, id, clock))!
      })
    },
  }),
  snooze: defineAction({
    description: "Remind about an open entry again in `days` days (default 7): osbot sends one more card at 10:00 that day. An agreed return day stays as it was.",
    kind: "write",
    input: snoozeInput,
    handler: (input) => snoozeLoan(input),
  }),
  addPerson: defineAction({
    description: "Add the name of an entry that isn't linked to People as a new person in People, and link it.",
    kind: "write",
    input: loanIdInput,
    handler: async ({ id }): Promise<LoanDetail> => {
      const clock = await viewerClock()
      const row = await asViewer((tx) => requireRow(tx, id))
      if (row.personId) throw new LoanInputError(`${row.personName ?? row.name} is already in People.`)
      const person = await addPerson(row.name)
      return asViewer(async (tx) => {
        await tx.update(l).set({ personId: person }).where(eq(l.id, id))
        return (await detail(tx, id, clock))!
      })
    },
  }),
  logInBudget: defineAction({
    description:
      "Record a money entry in Budget (on the first open account in its currency, tagged loan): which = handover (the day it changed hands: lent = money out, borrowed = money in) or return (the day it came back, the other way round). Once each.",
    kind: "write",
    input: logInBudgetInput,
    handler: async ({ id, which }): Promise<{ id: string; href: string }> => {
      const row = await asViewer(async (tx) => withLiveTransactions(tx, await requireRow(tx, id)))
      const existing = which === "handover" ? row.budgetTransactionId : row.returnTransactionId
      if (existing) return { id: existing, href: budgetHref(existing, which === "handover" ? row.startedOn : (row.closedOn ?? row.startedOn)) }
      const made = await recordInBudget(row, which)
      await asViewer((tx) =>
        tx
          .update(l)
          .set(which === "handover" ? { budgetTransactionId: made.id } : { returnTransactionId: made.id })
          .where(eq(l.id, id)),
      )
      return made
    },
  }),
  delete: defineAction({
    description: "Permanently delete a Lent & borrowed entry. Its photo stays in Files; transactions it logged stay in Budget.",
    kind: "write",
    input: loanIdInput,
    handler: async ({ id }) =>
      asViewer(async (tx) => {
        const deleted = await tx.delete(l).where(eq(l.id, id)).returning({ id: l.id })
        return { deleted: deleted.length }
      }),
  }),
}

