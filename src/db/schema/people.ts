import { sql } from "drizzle-orm"
import { check, date, foreignKey, index, integer, jsonb, pgTable, smallint, text, timestamp, unique, uuid } from "drizzle-orm/pg-core"
import { user } from "./auth"
import { filesFiles } from "./files"

// Module: people (a private personal CRM: birthdays, how to reach someone,
// when you last talked, gift ideas). Strictly private: no public policy of any
// kind, never in the sitemap, IndexNow or osbot's inline mode. RLS, triggers
// and grants live in the people RLS migration; Drizzle only describes the shape.

const ownerId = () =>
  text("owner_id")
    .notNull()
    .default(sql`app.current_user_id()`)
    .references(() => user.id, { onDelete: "cascade" })

/** How to reach someone: one entry of a person's free-form list. */
export const contactKinds = ["phone", "telegram", "whatsapp", "email", "instagram", "linkedin", "website", "other"] as const
export type ContactKind = (typeof contactKinds)[number]
export type ContactMethod = { kind: ContactKind; value: string; label: string }

/**
 * One person. The birthday is a day and a month, the year optional (for the
 * age). `contact_every_days` is how often the owner wants to be in touch (null
 * = no cadence); "last talked" is the latest entry of people_interactions, so
 * it is never stored twice. `photo_file_id` is a Files item (Files → People);
 * deleting the file just clears the photo.
 */
export const peoplePeople = pgTable(
  "people_people",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: ownerId(),
    name: text("name").notNull(),
    photoFileId: uuid("photo_file_id").references(() => filesFiles.id, { onDelete: "set null" }),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    birthdayMonth: smallint("birthday_month"),
    birthdayDay: smallint("birthday_day"),
    birthdayYear: smallint("birthday_year"),
    contacts: jsonb("contacts").$type<ContactMethod[]>().notNull().default(sql`'[]'::jsonb`),
    contactEveryDays: integer("contact_every_days"),
    notes: text("notes").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // The target of the gift ideas' and the timeline's (owner_id, person_id) foreign keys.
    unique("people_people_owner_id_key").on(t.ownerId, t.id),
    index("people_people_owner_name_idx").on(t.ownerId, t.name),
    index("people_people_photo_idx").on(t.photoFileId),
    check("people_people_name_length", sql`char_length(${t.name}) between 1 and 120`),
    check("people_people_notes_length", sql`char_length(${t.notes}) <= 5000`),
    check(
      "people_people_tags_valid",
      sql`cardinality(${t.tags}) <= 12 and array_position(${t.tags}, null) is null and char_length(array_to_string(${t.tags}, '')) <= 400`,
    ),
    check(
      "people_people_birthday_valid",
      sql`(${t.birthdayMonth} is null) = (${t.birthdayDay} is null)
        and (${t.birthdayYear} is null or ${t.birthdayMonth} is not null)
        and (${t.birthdayMonth} is null or ${t.birthdayMonth} between 1 and 12)
        and (${t.birthdayDay} is null or ${t.birthdayDay} between 1 and case when ${t.birthdayMonth} = 2 then 29 when ${t.birthdayMonth} in (4, 6, 9, 11) then 30 else 31 end)
        and (${t.birthdayYear} is null or ${t.birthdayYear} between 1900 and 2100)`,
    ),
    check("people_people_contacts_valid", sql`jsonb_typeof(${t.contacts}) = 'array' and jsonb_array_length(${t.contacts}) <= 20`),
    check("people_people_contact_every_range", sql`${t.contactEveryDays} is null or ${t.contactEveryDays} between 1 and 730`),
  ],
)

/**
 * Gift ideas for a person: the idea, a link, a price (minor units with its
 * currency) and the day it was given (null = still an idea).
 */
export const peopleGifts = pgTable(
  "people_gifts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: ownerId(),
    personId: uuid("person_id").notNull(),
    idea: text("idea").notNull(),
    url: text("url"),
    priceMinor: integer("price_minor"),
    currency: text("currency"),
    givenOn: date("given_on"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // With owner_id in the key, a gift idea can only belong to the owner's own person.
    foreignKey({
      name: "people_gifts_person_fk",
      columns: [t.ownerId, t.personId],
      foreignColumns: [peoplePeople.ownerId, peoplePeople.id],
    }).onDelete("cascade"),
    index("people_gifts_person_idx").on(t.personId),
    index("people_gifts_owner_idx").on(t.ownerId),
    check("people_gifts_idea_length", sql`char_length(${t.idea}) between 1 and 200`),
    check("people_gifts_url_valid", sql`${t.url} is null or (char_length(${t.url}) <= 2000 and ${t.url} ~* '^https?://')`),
    check(
      "people_gifts_price_valid",
      sql`(${t.priceMinor} is null) = (${t.currency} is null) and (${t.priceMinor} is null or ${t.priceMinor} >= 0) and (${t.currency} is null or ${t.currency} ~ '^[A-Z]{3}$')`,
    ),
  ],
)

/**
 * The timeline: each time the owner was in touch with a person ("Talked
 * today", or a past conversation logged by hand), with an optional one-line
 * note. The latest `day` is the person's "last talked".
 */
export const peopleInteractions = pgTable(
  "people_interactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: ownerId(),
    personId: uuid("person_id").notNull(),
    day: date("day").notNull(),
    note: text("note").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "people_interactions_person_fk",
      columns: [t.ownerId, t.personId],
      foreignColumns: [peoplePeople.ownerId, peoplePeople.id],
    }).onDelete("cascade"),
    index("people_interactions_person_day_idx").on(t.personId, t.day.desc()),
    index("people_interactions_owner_idx").on(t.ownerId),
    check("people_interactions_note_length", sql`char_length(${t.note}) <= 280`),
  ],
)
