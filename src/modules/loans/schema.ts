// Inputs and shared types for the loans module ("Lent & borrowed"). Client-safe.
import { z } from "zod"
import { loanDirections, loanStatuses, type LoanDirection, type LoanStatus } from "@/db/schema/loans"
import { CURRENCIES, formatMoney } from "@/modules/budget/lib/money"
import { isIsoDay } from "./lib/dates"
import { MAX_REMIND_AFTER_DAYS } from "./lib/reminders"
import type { LoanState } from "./lib/status"
import type { Balance } from "./lib/totals"

export { CURRENCIES, loanDirections, loanStatuses }
export type { Balance, LoanDirection, LoanState, LoanStatus }

/** Where photos taken in the form land in Files (top level, made on first use). */
export const LOANS_FOLDER = "Lent & borrowed"

export const views = ["lent", "borrowed", "returned"] as const
export type LoanView = (typeof views)[number]

const isoDay = z.string().refine(isIsoDay, "Use a date like 2026-12-24.")
const amount = z
  .object({
    minor: z.number().int("Amounts are whole minor units.").min(1, "Enter an amount above zero.").max(100_000_000_000, "That's too large."),
    currency: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{3}$/, "Use a currency code like CZK."),
  })
  .nullable()
const what = z.string().trim().max(200, "Keep it under 200 characters.")
const name = z.string().trim().min(1, "Say who it is.").max(120, "Keep the name under 120 characters.")
const note = z.string().trim().max(2000, "Keep the note under 2000 characters.")
const remindAfterDays = z
  .number()
  .int("Use whole days.")
  .min(1, "Remind after 1 day or more.")
  .max(MAX_REMIND_AFTER_DAYS, `Remind within ${MAX_REMIND_AFTER_DAYS} days.`)

export const createLoanInput = z
  .object({
    direction: z.enum(loanDirections, { error: "Lent or borrowed?" }),
    /** The thing ("drill", "book 'Piranesi'"), or what the money was for. */
    what: what.default(""),
    /** Money: minor units with the currency; null for a thing. */
    amount: amount.default(null),
    /** A People person; their name is used when `name` is left out. */
    personId: z.uuid().nullable().default(null),
    /** Who, as free text (when there's no person, or to keep the name as typed). */
    name: name.optional(),
    /** Also add `name` to People and link it. */
    addToPeople: z.boolean().default(false),
    /** The day it changed hands. Default: today (the owner's). */
    startedOn: isoDay.optional(),
    /** The agreed return day, if any: osbot reminds that day. */
    expectedOn: isoDay.nullable().default(null),
    /** Without an agreed day: remind this many days after it changed hands (default 14). */
    remindAfterDays: remindAfterDays.optional(),
    note: note.default(""),
    /** A photo of it: an image in Files. */
    photoFileId: z.uuid().nullable().default(null),
  })
  .refine((v) => v.what || v.amount, { message: "Say what it is, or the amount.", path: ["what"] })
  .refine((v) => v.personId || v.name, { message: "Say who it is.", path: ["name"] })

/** Only the fields given change. A new expected day or reminder day restarts the reminder from today. */
export const updateLoanInput = z.object({
  id: z.uuid(),
  direction: z.enum(loanDirections).optional(),
  what: what.optional(),
  amount: amount.optional(),
  /** null unlinks the person (the name stays). */
  personId: z.uuid().nullable().optional(),
  name: name.optional(),
  startedOn: isoDay.optional(),
  expectedOn: isoDay.nullable().optional(),
  /** When osbot reminds (YYYY-MM-DD). */
  remindOn: isoDay.optional(),
  note: note.optional(),
  photoFileId: z.uuid().nullable().optional(),
})

export const loanIdInput = z.object({ id: z.uuid() })

export const closeInput = z.object({
  id: z.uuid(),
  /** Default: today (the owner's). Not in the future, not before it changed hands. */
  on: isoDay.optional(),
})

export const snoozeInput = z.object({
  id: z.uuid(),
  /** Remind again this many days from today (default 7). */
  days: z.number().int().min(1).max(MAX_REMIND_AFTER_DAYS).default(7),
})

export const listLoansInput = z.object({
  /** lent / borrowed = still out; returned = the history (returned and written off). Default: everything. */
  view: z.enum(views).optional(),
  personId: z.uuid().optional(),
  /** Text in what, who or the note. */
  query: z.string().trim().max(100).optional(),
  limit: z.number().int().min(1).max(1000).default(500),
})

export const forPersonInput = z.object({ personId: z.uuid() })

export const quickAddInput = z.object({
  direction: z.enum(loanDirections),
  /** "Petr drill", "Anna 500 czk", "дал Пете дрель": who first, then what or the amount. */
  text: z.string().trim().min(1, "Send who and what.").max(2000),
})

export const logInBudgetInput = z.object({
  id: z.uuid(),
  /** "handover": the day it changed hands; "return": the day it came back. */
  which: z.enum(["handover", "return"]).default("handover"),
})

export type Money = { minor: number; currency: string }

export type LoanItem = {
  id: string
  direction: LoanDirection
  what: string
  amount: Money | null
  /** "Drill", "CZK 500", "CZK 500 · rent". */
  title: string
  personId: string | null
  /** Who: the linked person's name as it is now, else the name as typed. */
  name: string
  startedOn: string
  expectedOn: string | null
  remindOn: string
  note: string
  photoFileId: string | null
  status: LoanStatus
  closedOn: string | null
  state: LoanState
  /** The Budget transactions "Log in Budget" made (links into Budget). */
  budget: { handover: string | null; return: string | null }
  createdAt: string
  updatedAt: string
}

export type LoanDetail = LoanItem & {
  today: string
  /** The day of the next Telegram card, or null. */
  nextReminder: string | null
  /** Whether "Log in Budget" can be offered (the Budget module is there). */
  budgetAvailable: boolean
}

export type LoansList = { today: string; loans: LoanItem[]; balances: Balance[] }

export type PersonLoans = { today: string; open: LoanItem[]; balances: Balance[] }

/** "Drill", "CZK 500", "CZK 500 · rent". */
export function loanTitle(loan: { what: string; amount: Money | null }) {
  const money = loan.amount ? formatMoney(loan.amount.minor, loan.amount.currency) : ""
  return [money, loan.what].filter(Boolean).join(" · ") || "Something"
}
