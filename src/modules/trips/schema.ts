// Inputs and shared types for the trips module. Client-safe.
import { z } from "zod"
import { tripItemKinds, tripStatuses, type TripDestination, type TripItemKind, type TripStatus } from "@/db/schema/trips"
import type { DocumentKind } from "@/db/schema/documents"
import { placeInput } from "@/modules/weather/lib/places"
import { isIsoDay } from "./lib/dates"
import { DEFAULT_VALIDITY_MONTHS, MAX_VALIDITY_MONTHS, type DocumentsCheck } from "./lib/documents-check"
import type { PlanItem } from "./lib/itinerary"
import { MAX_ITEM_CHARS, MAX_PACKING_ITEMS, type PackingProgress } from "./lib/packing"
import { cleanTag, TAG_SHAPE } from "./lib/tag"
import type { TripForecast } from "./lib/weather"

export { tripItemKinds, tripStatuses }
export type { TripDestination, TripItemKind, TripStatus, PlanItem }

/** Tickets uploaded from a trip land in Files → Trips → <trip name>. */
export const TRIPS_FOLDER = "Trips"
export const MAX_DESTINATIONS = 10
export const MAX_FILES = 50
export const MAX_DOCUMENTS = 20
/** A trip lasts at most a year (the table's check). */
export const MAX_TRIP_DAYS = 366

const isoDay = z.string().refine(isIsoDay, "Use a date like 2027-05-01.")
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a 24-hour time like 09:30.")
const currency = z.string().regex(/^[A-Z]{3}$/, "Use a three-letter currency code like EUR.")

export const tripFields = {
  name: z.string().trim().min(1, "Give the trip a name, e.g. Lisbon.").max(80, "Keep the name under 80 characters."),
  destinations: z.array(placeInput).max(MAX_DESTINATIONS, `Up to ${MAX_DESTINATIONS} destinations.`),
  startsOn: isoDay,
  endsOn: isoDay,
  status: z.enum(tripStatuses).nullable(),
  notes: z.string().trim().max(5000, "Keep notes under 5,000 characters."),
  budgetTag: z
    .string()
    .transform(cleanTag)
    .refine((v) => TAG_SHAPE.test(v), "A tag is one word: letters, digits, - and _, up to 40 characters."),
  plannedBudgetMinor: z.number().int().min(0).max(100_000_000_000).nullable(),
  plannedCurrency: currency.nullable(),
  validityMonths: z.number().int().min(0).max(MAX_VALIDITY_MONTHS),
}

const datesInOrder = (v: { startsOn?: string; endsOn?: string }) => !v.startsOn || !v.endsOn || v.startsOn <= v.endsOn
const datesMessage = {
  message: "The trip can't end before it starts.",
  path: ["endsOn"],
}

export const createTripInput = z
  .object({
    name: tripFields.name,
    destinations: tripFields.destinations.default([]),
    startsOn: tripFields.startsOn,
    endsOn: tripFields.endsOn,
    status: tripFields.status.default(null),
    notes: tripFields.notes.default(""),
    /** Omitted = made from the name ("lisbon"), unique among the owner's trips. */
    budgetTag: tripFields.budgetTag.optional(),
    plannedBudgetMinor: tripFields.plannedBudgetMinor.default(null),
    /** Omitted with a planned budget = the Budget's base currency. */
    plannedCurrency: tripFields.plannedCurrency.optional(),
    validityMonths: tripFields.validityMonths.default(DEFAULT_VALIDITY_MONTHS),
    /** Documents (ids) to check; omitted = the owner's passports. */
    documentIds: z.array(z.uuid()).max(MAX_DOCUMENTS).optional(),
    /** Show the trip as an all-day span in Calendar (default yes). */
    inCalendar: z.boolean().default(true),
  })
  .refine(datesInOrder, datesMessage)

/** Only the fields given change. */
export const updateTripInput = z
  .object({
    id: z.uuid(),
    name: tripFields.name.optional(),
    destinations: tripFields.destinations.optional(),
    startsOn: tripFields.startsOn.optional(),
    endsOn: tripFields.endsOn.optional(),
    status: tripFields.status.optional(),
    notes: tripFields.notes.optional(),
    budgetTag: tripFields.budgetTag.optional(),
    plannedBudgetMinor: tripFields.plannedBudgetMinor.optional(),
    plannedCurrency: tripFields.plannedCurrency.optional(),
    validityMonths: tripFields.validityMonths.optional(),
    inCalendar: z.boolean().optional(),
  })
  .refine(datesInOrder, datesMessage)

export const tripIdInput = z.object({ id: z.uuid() })

export const listTripsInput = z.object({
  query: z.string().trim().max(100).optional(),
  status: z.enum(tripStatuses).optional(),
  limit: z.number().int().min(1).max(200).default(100),
})

const itemFields = {
  kind: z.enum(tripItemKinds, {
    error: "Pick transport, stay, activity or other.",
  }),
  title: z.string().trim().min(1, "Say what it is, e.g. Flight to Lisbon.").max(200, "Keep the title under 200 characters."),
  day: isoDay,
  startTime: clock.nullable(),
  endsOn: isoDay.nullable(),
  endTime: clock.nullable(),
  address: z.string().trim().max(300, "Keep the address under 300 characters."),
  bookingRef: z.string().trim().max(100, "Keep the booking reference under 100 characters."),
  url: z
    .string()
    .trim()
    .max(2000)
    .refine((v) => v === "" || /^https?:\/\/\S+$/i.test(v), "A link starts with https://"),
  notes: z.string().trim().max(2000, "Keep notes under 2,000 characters."),
}

const endsAfterStart = (v: { day?: string; endsOn?: string | null }) => !v.day || !v.endsOn || v.endsOn >= v.day
const endsMessage = {
  message: "It can't end before the day it starts.",
  path: ["endsOn"],
}

export const addItemInput = z
  .object({
    tripId: z.uuid(),
    kind: itemFields.kind.default("activity"),
    title: itemFields.title,
    day: itemFields.day,
    startTime: itemFields.startTime.default(null),
    endsOn: itemFields.endsOn.default(null),
    endTime: itemFields.endTime.default(null),
    address: itemFields.address.default(""),
    bookingRef: itemFields.bookingRef.default(""),
    url: itemFields.url.default(""),
    notes: itemFields.notes.default(""),
  })
  .refine(endsAfterStart, endsMessage)

export const updateItemInput = z
  .object({
    id: z.uuid(),
    kind: itemFields.kind.optional(),
    title: itemFields.title.optional(),
    day: itemFields.day.optional(),
    startTime: itemFields.startTime.optional(),
    endsOn: itemFields.endsOn.optional(),
    endTime: itemFields.endTime.optional(),
    address: itemFields.address.optional(),
    bookingRef: itemFields.bookingRef.optional(),
    url: itemFields.url.optional(),
    notes: itemFields.notes.optional(),
  })
  .refine(endsAfterStart, endsMessage)

export const itemIdInput = z.object({ id: z.uuid() })

export const attachFilesInput = z.object({
  id: z.uuid(),
  fileIds: z
    .array(z.uuid())
    .min(1)
    .max(MAX_FILES, `Attach up to ${MAX_FILES} files.`)
    .transform((ids) => [...new Set(ids)]),
})
export const detachFileInput = z.object({ id: z.uuid(), fileId: z.uuid() })

export const setDocumentsInput = z.object({
  id: z.uuid(),
  documentIds: z
    .array(z.uuid())
    .max(MAX_DOCUMENTS, `Up to ${MAX_DOCUMENTS} documents.`)
    .transform((ids) => [...new Set(ids)]),
  validityMonths: tripFields.validityMonths.optional(),
})

const packingText = z.string().trim().min(1).max(MAX_ITEM_CHARS, `Keep each item under ${MAX_ITEM_CHARS} characters.`)

export const addPackingInput = z.object({
  id: z.uuid(),
  items: z.array(packingText).min(1).max(MAX_PACKING_ITEMS),
})
export const setPackedInput = z.object({
  itemId: z.uuid(),
  checked: z.boolean(),
})
export const renamePackingInput = z.object({
  itemId: z.uuid(),
  text: packingText,
})
export const packingItemIdInput = z.object({ itemId: z.uuid() })
export const resetPackingInput = z.object({ id: z.uuid() })
export const applyTemplateInput = z.object({
  id: z.uuid(),
  /** "builtin:weekend" / "builtin:beach" / "builtin:winter", or the id of one of the owner's templates. */
  template: z.string().min(1).max(60),
})
export const saveTemplateInput = z.object({
  id: z.uuid(),
  name: z.string().trim().min(1, "Name the template, e.g. City break.").max(60, "Keep the name under 60 characters."),
})
export const templateIdInput = z.object({ templateId: z.uuid() })

export const setCoverInput = z.object({
  id: z.uuid(),
  fileId: z.uuid().nullable(),
})

// --- results ---------------------------------------------------------------------------

export type AttachedFile = {
  id: string
  name: string
  size: number
  mime: string
  folderName?: string | null
}

export type PackingItem = {
  id: string
  text: string
  checked: boolean
  position: number
}

export type PackingTemplate = {
  ref: string
  name: string
  items: string[]
  builtin: boolean
}

export type TripSummary = {
  id: string
  name: string
  destinations: TripDestination[]
  startsOn: string
  endsOn: string
  /** What the owner set, or null = from the dates. */
  statusSet: TripStatus | null
  /** The status shown: the owner's, or the dates'. */
  status: TripStatus
  /** "in 12 days", "Day 3 of 8", "ended yesterday". */
  countdown: string
  coverFileId: string | null
  budgetTag: string
  packing: PackingProgress
  createdAt: string
  updatedAt: string
}

export type TripDocumentOption = {
  id: string
  name: string
  kind: DocumentKind
  expiresOn: string
}

export type TripDetail = TripSummary & {
  today: string
  notes: string
  plannedBudgetMinor: number | null
  plannedCurrency: string | null
  validityMonths: number
  folderId: string | null
  calendarEventId: string | null
  items: PlanItem[]
  files: AttachedFile[]
  packingItems: PackingItem[]
  documents: DocumentsCheck
}

export type TripBudget = {
  tag: string
  /** The Budget's base currency: everything below is in it. */
  currency: string
  /** The planned budget in the base currency (converted at today's ČNB rate when planned in another); null = none set. */
  plannedMinor: number | null
  /** The planned budget as entered, when it's in another currency. */
  plannedOriginal: { minor: number; currency: string } | null
  /** Spent: the tagged expenses minus tagged refunds, transfers left out. */
  spentMinor: number
  count: number
  /** Tagged amounts no ČNB rate could convert, per currency: not in spentMinor. */
  unconverted: { currency: string; minor: number }[]
  /** At least one amount used an older rate. */
  approximate: boolean
  /** The latest tagged transactions, newest first. */
  recent: {
    id: string
    occurredOn: string
    note: string
    categoryName: string | null
    amountMinor: number
    currency: string
    /** In the base currency; null when it couldn't be converted. Equal to amountMinor in the base currency. */
    baseMinor: number | null
  }[]
}

export type TripWeather = { place: TripDestination; forecast: TripForecast }[]

/** The trip under way today, for the morning brief and Today. */
export type TripToday = {
  id: string
  name: string
  /** "Day 3 of 8". */
  dayLabel: string
  today: string
  items: {
    title: string
    kind: TripItemKind
    time: string | null
    ending: boolean
    address: string
  }[]
  url: string
} | null
