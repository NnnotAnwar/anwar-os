// Inputs and shared types for the people module. Client-safe.
import { z } from "zod"
import { contactKinds, type ContactKind, type ContactMethod } from "@/db/schema/people"
import { CURRENCIES } from "@/modules/budget/lib/money"
import { isValidBirthday, type Birthday, type UpcomingBirthday } from "./lib/birthdays"
import { MAX_CONTACT_EVERY_DAYS, type ContactStatus } from "./lib/cadence"
import { daysBetween, isIsoDay } from "./lib/dates"

export { contactKinds, CURRENCIES }
export type { ContactKind, ContactMethod, Birthday }

/** Where photos uploaded from the person form land in Files (top level, made on first use). */
export const PEOPLE_FOLDER = "People"

export const MAX_TAGS = 12
export const MAX_TAG_LENGTH = 32
export const MAX_CONTACTS = 20
/** Tags the form suggests before the owner has any of their own. */
export const SUGGESTED_TAGS = ["family", "friends", "work"] as const

const isoDay = z.string().refine(isIsoDay, "Use a date like 2026-12-24.")

const name = z.string().trim().min(1, "Give them a name.").max(120, "Keep the name under 120 characters.")

/** Tags are lower case, trimmed, without duplicates, in the order given. */
const tags = z
  .array(z.string().trim().toLowerCase().min(1, "A tag can't be empty.").max(MAX_TAG_LENGTH, `Keep tags under ${MAX_TAG_LENGTH} characters.`))
  .max(MAX_TAGS, `Up to ${MAX_TAGS} tags.`)
  .transform((list) => [...new Set(list)])

const birthday = z
  .object({
    month: z.number().int().min(1).max(12),
    day: z.number().int().min(1).max(31),
    year: z.number().int().min(1900, "Use a birth year from 1900 on.").max(2100).nullable().default(null),
  })
  .refine((b) => isValidBirthday(b), { message: "That day doesn't exist in that month.", path: ["day"] })
  .nullable()

const contact = z.object({
  kind: z.enum(contactKinds, { error: "Pick how to reach them." }),
  value: z.string().trim().min(1, "Fill in the contact or remove the row.").max(200, "Keep a contact under 200 characters."),
  label: z.string().trim().max(40, "Keep a label under 40 characters.").default(""),
})

const contacts = z.array(contact).max(MAX_CONTACTS, `Up to ${MAX_CONTACTS} contacts.`)

const contactEveryDays = z
  .number()
  .int("Use whole days.")
  .min(1, "At least every day.")
  .max(MAX_CONTACT_EVERY_DAYS, "Up to every two years (730 days).")
  .nullable()

const notes = z.string().max(5000, "Keep notes under 5000 characters.")

export const personFields = { name, tags, birthday, contacts, contactEveryDays, notes, photoFileId: z.uuid().nullable() }

export const createPersonInput = z.object({
  name,
  tags: tags.default([]),
  birthday: birthday.default(null),
  contacts: contacts.default([]),
  contactEveryDays: contactEveryDays.default(null),
  notes: notes.default(""),
  photoFileId: z.uuid().nullable().default(null),
  /** When you last talked (YYYY-MM-DD, not in the future): the timeline's first entry. */
  lastTalkedOn: isoDay.nullable().default(null),
})

/** Only the fields given change. */
export const updatePersonInput = z.object({
  id: z.uuid(),
  name: name.optional(),
  tags: tags.optional(),
  birthday: birthday.optional(),
  contacts: contacts.optional(),
  contactEveryDays: contactEveryDays.optional(),
  notes: notes.optional(),
  photoFileId: z.uuid().nullable().optional(),
})

export const personIdInput = z.object({ id: z.uuid() })

export const listPeopleInput = z.object({
  query: z.string().trim().max(100).optional(),
  tag: z.string().trim().toLowerCase().max(MAX_TAG_LENGTH).optional(),
  limit: z.number().int().min(1).max(500).default(200),
})

export const upcomingInput = z.object({
  /** Birthdays within this many days (0 = today only). */
  days: z.number().int().min(0).max(366).default(30),
})

/** Up to a year of birthdays at a time (the calendar asks for six weeks). */
export const MAX_BIRTHDAY_RANGE_DAYS = 366

export const birthdaysInput = z
  .object({ from: isoDay, to: isoDay })
  .refine((r) => r.from <= r.to, { message: "`from` should be on or before `to`.", path: ["to"] })
  .refine((r) => daysBetween(r.from, r.to) <= MAX_BIRTHDAY_RANGE_DAYS, { message: "Ask for a year of birthdays at most.", path: ["to"] })

export const talkedInput = z.object({
  id: z.uuid(),
  /** Default: the owner's today. Not in the future. */
  day: isoDay.optional(),
  note: z.string().trim().max(280, "Keep the note to one line (280 characters).").default(""),
})

export const interactionIdInput = z.object({ id: z.uuid() })

const giftIdea = z.string().trim().min(1, "Describe the gift idea.").max(200, "Keep the idea under 200 characters.")
const giftUrl = z
  .string()
  .trim()
  .max(2000, "That link is too long.")
  .transform((v) => (v && !/^https?:\/\//i.test(v) ? `https://${v}` : v))
  .pipe(z.union([z.literal(""), z.url({ protocol: /^https?$/, error: "Use a web link (https://…)." })]))
  .transform((v) => v || null)
  .nullable()
const giftPrice = z
  .object({
    minor: z.number().int().min(0, "A price can't be negative.").max(2_000_000_000, "That price is too high."),
    currency: z.string().regex(/^[A-Z]{3}$/, "Use a currency code like CZK."),
  })
  .nullable()

export const addGiftInput = z.object({
  personId: z.uuid(),
  idea: giftIdea,
  url: giftUrl.default(null),
  price: giftPrice.default(null),
})

export const updateGiftInput = z.object({
  id: z.uuid(),
  idea: giftIdea.optional(),
  url: giftUrl.optional(),
  price: giftPrice.optional(),
  /** The day it was given (YYYY-MM-DD); null = back to an idea. */
  givenOn: isoDay.nullable().optional(),
})

export const giftIdInput = z.object({ id: z.uuid() })

export const giftWatchInput = z.object({ id: z.uuid(), on: z.boolean() })

/**
 * A gift idea's price watch, from the Price watch module (its giftWatches
 * action) when that module is on: the gift's price then follows the watch.
 */
export type GiftPriceWatch = {
  giftId: string
  watchId: string
  active: boolean
  status: "pending" | "ok" | "unavailable"
  priceLabel: string | null
  lowestLabel: string | null
  reasonLabel: string | null
  href: string
}

export type Gift = {
  id: string
  idea: string
  url: string | null
  price: { minor: number; currency: string } | null
  givenOn: string | null
  createdAt: string
}

export type Interaction = { id: string; day: string; note: string; createdAt: string }

export type PersonItem = {
  id: string
  name: string
  photoFileId: string | null
  tags: string[]
  birthday: Birthday | null
  /** The next birthday from today, when there is one. */
  nextBirthday: UpcomingBirthday | null
  /** The latest day in the timeline. */
  lastTalkedOn: string | null
  contactEveryDays: number | null
  contact: ContactStatus
  /** Gift ideas not given yet. */
  openGifts: number
  createdAt: string
  updatedAt: string
}

export type PersonDetail = PersonItem & {
  today: string
  contacts: ContactMethod[]
  notes: string
  gifts: Gift[]
  /** Newest first (the latest TIMELINE_SHOWN). */
  timeline: Interaction[]
  timelineTotal: number
}

export type PeopleList = { today: string; people: PersonItem[] }

export type Upcoming = {
  today: string
  /** Birthdays within the asked days, soonest first. */
  birthdays: (PersonItem & { nextBirthday: UpcomingBirthday })[]
  /** People past their cadence, most overdue first. */
  overdue: PersonItem[]
}

export type BirthdayOccurrence = { personId: string; name: string; date: string; age: number | null }
