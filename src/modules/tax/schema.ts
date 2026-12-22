// Inputs and shared types for the tax module. Client-safe.
import { z } from "zod"
import {
  taxEmployerAnswers,
  taxFilingMethods,
  taxItemStatuses,
  taxOtherIncomeAnswers,
  taxSideJobAnswers,
  taxYesNoAnswers,
  type TaxFilingMethod,
  type TaxItemStatus,
} from "@/db/schema/tax"
import type { Deadline, DeadlineId } from "./lib/deadlines"
import type { Answers, Verdict } from "./lib/path"
import { BIRTH_NUMBER_MESSAGE, looksLikeBirthNumber } from "./lib/personal-id"
import type { YearMoney } from "./lib/summary"

export { taxEmployerAnswers, taxFilingMethods, taxItemStatuses, taxOtherIncomeAnswers, taxSideJobAnswers, taxYesNoAnswers }
export type { Answers, Deadline, DeadlineId, TaxFilingMethod, TaxItemStatus, Verdict, YearMoney }

export const MAX_FILES_PER_ITEM = 20
export const MAX_ITEMS = 60
export const MIN_YEAR = 2000
export const MAX_YEAR = 2100

/** Free text that never carries a birth number (rodné číslo). */
const safeText = (max: number, tooLong: string) =>
  z
    .string()
    .trim()
    .max(max, tooLong)
    .refine((v) => !looksLikeBirthNumber(v), BIRTH_NUMBER_MESSAGE)

export const yearNumber = z.number().int("Use a year like 2026.").min(MIN_YEAR, "Pick a year from 2000.").max(MAX_YEAR, "Pick a year up to 2100.")

export const yearInput = z.object({ year: yearNumber })

/** Only the fields given change; null clears an answer. */
export const updateYearInput = z.object({
  year: yearNumber,
  employers: z.enum(taxEmployerAnswers).nullable().optional(),
  sideJob: z.enum(taxSideJobAnswers).nullable().optional(),
  declaration: z.enum(taxYesNoAnswers).nullable().optional(),
  otherIncome: z.enum(taxOtherIncomeAnswers).nullable().optional(),
  foreignIncome: z.enum(taxYesNoAnswers).nullable().optional(),
  filing: z.enum(taxFilingMethods).optional(),
  notes: safeText(2000, "Keep notes under 2000 characters.").optional(),
})

const itemTitle = z
  .string()
  .trim()
  .min(1, "Give it a name, e.g. Rent contract.")
  .max(120, "Keep the name under 120 characters.")
  .refine((v) => !looksLikeBirthNumber(v), BIRTH_NUMBER_MESSAGE)

export const addItemInput = z
  .object({
    year: yearNumber,
    /** A paper from the library (lib/checklist.ts) by its id, or "custom" with a title. */
    kind: z.string().trim().regex(/^[a-z0-9-]{1,40}$/, "Pick a paper from the list.").default("custom"),
    /** Required for "custom"; for a library paper it replaces the usual name (e.g. "Potvrzení: Restaurant XY"). */
    title: itemTitle.optional(),
  })
  .refine((v) => v.kind !== "custom" || v.title, { message: "Give it a name, e.g. Rent contract.", path: ["title"] })

export const updateItemInput = z.object({
  id: z.uuid(),
  title: itemTitle.optional(),
  status: z.enum(taxItemStatuses).optional(),
  note: safeText(1000, "Keep the note under 1000 characters.").optional(),
})

export const itemIdInput = z.object({ id: z.uuid() })

export const attachFilesInput = z.object({
  id: z.uuid(),
  fileIds: z.array(z.uuid()).min(1, "Pick a file.").max(MAX_FILES_PER_ITEM, `Attach up to ${MAX_FILES_PER_ITEM} files.`),
})

export const detachFileInput = z.object({ id: z.uuid(), fileId: z.uuid() })

export const excludeInput = z.object({
  year: yearNumber,
  /** A Budget transaction id from the year's summary. */
  transactionId: z.uuid(),
  excluded: z.boolean(),
})

export const reminderKinds = ["return", "settlement"] as const
export type ReminderKind = (typeof reminderKinds)[number]
export const reminderInput = z.object({ year: yearNumber, which: z.enum(reminderKinds) })

export type AttachedFile = { id: string; name: string; size: number; mime: string }

export type TaxItem = {
  id: string
  kind: string
  title: string
  /** The library paper's Czech name, hint and rule; empty for a custom one. */
  czech: string
  hint: string
  rule: string | null
  status: TaxItemStatus
  note: string
  files: AttachedFile[]
}

export type ItemCounts = { total: number; ready: number; requested: number; missing: number; notNeeded: number }

export type TaxYearSummary = {
  id: string
  year: number
  filing: TaxFilingMethod
  verdict: Verdict["kind"]
  counts: ItemCounts
  main: Deadline
}

export type Suggestion = { id: string; title: string; czech: string; hint: string }

export type TaxYearDetail = {
  id: string
  year: number
  today: string
  answers: Answers
  filing: TaxFilingMethod
  notes: string
  items: TaxItem[]
  counts: ItemCounts
  verdict: Verdict
  deadlines: Deadline[]
  main: DeadlineId
  /** Papers the answers point to that aren't on the list yet. */
  suggestions: Suggestion[]
  /** Library papers that can be added (the "Add a paper" menu). */
  addable: Suggestion[]
  excludedCount: number
  /** Set when the year isn't the one the rules were checked for. */
  rulesNote: string | null
  /** The Files folder uploads go to, once made. */
  folderId: string | null
}

/** A Maintenance item that reminds about this year (osbot sends its Telegram cards). */
export type LinkedReminder = {
  which: ReminderKind
  id: string
  title: string
  dueOn: string
  href: string
  /** The deadline it should be on, for this year and filing method. */
  expected: string
  /** Its due date is in the season of this year's deadlines (the year after the tax year), so it can be moved to `expected`. */
  sameSeason: boolean
}

export type Reminders = {
  /** False when the Maintenance module isn't available. */
  available: boolean
  linked: LinkedReminder[]
  /** The reminder this year's path calls for, when there isn't one yet. */
  missing: { which: ReminderKind; label: string; day: string } | null
}
