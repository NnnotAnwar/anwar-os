// Inputs and shared types for the warranties module. Client-safe.
import { z } from "zod"
import { warrantyClaimOutcomes, warrantyFileKinds, type WarrantyClaimOutcome, type WarrantyFileKind } from "@/db/schema/warranties"
import { isIsoDay } from "./lib/dates"
import { MAX_MONTHS } from "./lib/period"
import type { WarrantyStatus } from "./lib/status"

export { warrantyClaimOutcomes, warrantyFileKinds }
export type { WarrantyClaimOutcome, WarrantyFileKind, WarrantyStatus }

export const fileKindLabels: Record<WarrantyFileKind, string> = {
  receipt: "Receipt",
  invoice: "Invoice",
  warranty: "Warranty card",
  manual: "Manual",
  other: "Other",
}

const isoDay = z.string().refine(isIsoDay, "Use a date like 2026-12-24.")
const currency = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, "Use a currency code like CZK.")
const priceMinor = z.number().int("Amounts are whole minor units.").min(0, "A price can't be negative.").max(100_000_000_000, "That's too large.")

/** How long it's covered: N months from the purchase (24 by default) or until a given day. */
export const periodInput = z.discriminatedUnion(
  "kind",
  [
    z.object({ kind: z.literal("months"), months: z.number().int("Use whole months.").min(1, "At least 1 month.").max(MAX_MONTHS, "Up to 50 years.") }),
    z.object({ kind: z.literal("until"), endsOn: isoDay }),
  ],
  { error: "Pick how long the warranty runs." },
)
export type PeriodInput = z.infer<typeof periodInput>

export const fileLinkInput = z.object({ fileId: z.uuid(), kind: z.enum(warrantyFileKinds).default("other") })

const fields = {
  name: z.string().trim().min(1, "Give it a name, e.g. Dyson V12.").max(120, "Keep the name under 120 characters."),
  shop: z.string().trim().max(120, "Keep the shop under 120 characters."),
  price: z.object({ minor: priceMinor, currency }).nullable(),
  serialNumber: z.string().trim().max(100, "Keep the serial number under 100 characters."),
  notes: z.string().trim().max(2000, "Keep notes under 2000 characters."),
  budgetTransactionId: z.uuid().nullable(),
}

export const createItemInput = z.object({
  name: fields.name,
  shop: fields.shop.default(""),
  purchasedOn: isoDay,
  /** The price, in minor units, with its currency; null = not noted. */
  price: fields.price.default(null),
  /** Default: 24 months, the Czech statutory period for consumer goods. */
  period: periodInput.default({ kind: "months", months: 24 }),
  serialNumber: fields.serialNumber.default(""),
  notes: fields.notes.default(""),
  /** The Budget transaction it was paid with (one of the viewer's own). */
  budgetTransactionId: fields.budgetTransactionId.default(null),
  /** Files items to link right away (the receipt, the manual…). */
  files: z.array(fileLinkInput).max(20).default([]),
})

/** Only the fields given change. A new end date restarts the reminders from today. */
export const updateItemInput = z.object({
  id: z.uuid(),
  name: fields.name.optional(),
  shop: fields.shop.optional(),
  purchasedOn: isoDay.optional(),
  price: fields.price.optional(),
  period: periodInput.optional(),
  serialNumber: fields.serialNumber.optional(),
  notes: fields.notes.optional(),
  budgetTransactionId: fields.budgetTransactionId.optional(),
})

export const itemIdInput = z.object({ id: z.uuid() })

export const views = ["active", "expired", "all"] as const
export type View = (typeof views)[number]

export const listItemsInput = z.object({
  /** Text in the name, shop, serial number or notes. */
  query: z.string().trim().max(100).optional(),
  /** active = under warranty, ending soon or a claim open; expired = ended, or replaced / refunded. */
  view: z.enum(views).default("all"),
  limit: z.number().int().min(1).max(500).default(300),
})

export const endingInput = z.object({
  /** Purchases whose warranty ends within this many days from today. */
  days: z.number().int().min(0).max(366).default(30),
})

export const attachFilesInput = z.object({ id: z.uuid(), files: z.array(fileLinkInput).min(1).max(20) })
export const detachFileInput = z.object({ id: z.uuid(), fileId: z.uuid() })
export const setFileKindInput = z.object({ id: z.uuid(), fileId: z.uuid(), kind: z.enum(warrantyFileKinds) })

const claimFields = {
  claimedOn: isoDay,
  issue: z.string().trim().min(1, "Say what happened, e.g. The battery stopped charging.").max(1000, "Keep it under 1000 characters."),
  outcome: z.enum(warrantyClaimOutcomes),
  resolution: z.string().trim().max(1000, "Keep it under 1000 characters."),
  resolvedOn: isoDay.nullable(),
}

export const addClaimInput = z.object({
  id: z.uuid(),
  claimedOn: claimFields.claimedOn,
  issue: claimFields.issue,
  outcome: claimFields.outcome.default("open"),
  resolution: claimFields.resolution.default(""),
  /** When it was settled; null while open (default: today once it's settled). */
  resolvedOn: claimFields.resolvedOn.optional(),
})

export const updateClaimInput = z.object({
  claimId: z.uuid(),
  claimedOn: claimFields.claimedOn.optional(),
  issue: claimFields.issue.optional(),
  outcome: claimFields.outcome.optional(),
  resolution: claimFields.resolution.optional(),
  resolvedOn: claimFields.resolvedOn.optional(),
})

export const claimIdInput = z.object({ claimId: z.uuid() })

export const recentExpensesInput = z.object({
  /** Text in the note, category or tags (Budget's own search). */
  query: z.string().trim().max(100).optional(),
  limit: z.number().int().min(1).max(100).default(30),
})

export type Money = { minor: number; currency: string }
export type LinkedFile = { id: string; name: string; mime: string; size: number; kind: WarrantyFileKind }
export type FileRef = Pick<LinkedFile, "id" | "name" | "mime">

export type WarrantyItem = {
  id: string
  name: string
  shop: string
  purchasedOn: string
  price: Money | null
  /** Null = a custom end date. */
  warrantyMonths: number | null
  /** The last covered day. */
  endsOn: string
  /** "2 years", "Custom end date". */
  periodLabel: string
  serialNumber: string
  notes: string
  budgetTransactionId: string | null
  /** Opens the transaction in Budget. */
  budgetHref: string | null
  status: WarrantyStatus
  /** The first file marked Receipt, if any. */
  receipt: FileRef | null
  fileCount: number
  claimCount: number
  latestClaim: { outcome: WarrantyClaimOutcome; claimedOn: string } | null
  createdAt: string
  updatedAt: string
}

export type Claim = {
  id: string
  claimedOn: string
  issue: string
  outcome: WarrantyClaimOutcome
  resolution: string
  resolvedOn: string | null
}

/** A Budget expense to link (from the budget module's listTransactions). Amount is positive, what was spent. */
export type ExpenseOption = {
  id: string
  occurredOn: string
  amountMinor: number
  currency: string
  note: string
  categoryName: string | null
  accountName: string
}

export type WarrantyDetail = WarrantyItem & {
  today: string
  files: LinkedFile[]
  claims: Claim[]
  /** The next Telegram card: 30 or 7 days before, and its day; null when none is coming. */
  nextReminder: { days: number; day: string } | null
  /** The linked Budget transaction, when it still exists and Budget is available. */
  transaction: ExpenseOption | null
}

export type ItemsList = { today: string; items: WarrantyItem[] }
