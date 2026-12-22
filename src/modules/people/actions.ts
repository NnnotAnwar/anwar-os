import "server-only"
import { and, asc, desc, eq, inArray, isNotNull, or, sql, type SQL } from "drizzle-orm"
import { z } from "zod"
import { asViewer, requireViewer } from "@/core/auth"
import { defineAction } from "@/core/module"
import type { Tx } from "@/db"
import { filesFiles, peopleGifts as g, peopleInteractions as i, peoplePeople as p, type ContactMethod } from "@/db/schema"
import { foldedLike, likeContains } from "@/lib/sql-like"
import { ageOn, birthdaysBetween, upcomingBirthday, type Birthday } from "./lib/birthdays"
import { contactStatus, isOverdue } from "./lib/cadence"
import { ownerClock } from "./lib/dates"
import {
  addGiftInput,
  birthdaysInput,
  createPersonInput,
  giftIdInput,
  interactionIdInput,
  listPeopleInput,
  personIdInput,
  talkedInput,
  updateGiftInput,
  updatePersonInput,
  upcomingInput,
  type BirthdayOccurrence,
  type Gift,
  type Interaction,
  type PeopleList,
  type PersonDetail,
  type PersonItem,
  type Upcoming,
} from "./schema"

/** A message the UI and the bot can show as is (missing person, a photo that isn't yours…). */
export class PeopleInputError extends Error {}

/** How many timeline entries the person page shows. */
export const TIMELINE_SHOWN = 50

// Written out with aliases: drizzle renders interpolated columns unqualified,
// and an unqualified "id" inside the subquery would be the inner table's own.
const lastTalked = sql<string | null>`(select max(x.day)::text from people_interactions x where x.person_id = people_people.id)`
const openGifts = sql<number>`(select count(*)::int from people_gifts x where x.person_id = people_people.id and x.given_on is null)`

const columns = {
  id: p.id,
  name: p.name,
  photoFileId: p.photoFileId,
  tags: p.tags,
  birthdayMonth: p.birthdayMonth,
  birthdayDay: p.birthdayDay,
  birthdayYear: p.birthdayYear,
  contactEveryDays: p.contactEveryDays,
  lastTalkedOn: lastTalked,
  openGifts,
  createdAt: p.createdAt,
  updatedAt: p.updatedAt,
}

export type PersonRow = {
  id: string
  name: string
  photoFileId: string | null
  tags: string[]
  birthdayMonth: number | null
  birthdayDay: number | null
  birthdayYear: number | null
  contactEveryDays: number | null
  lastTalkedOn: string | null
  openGifts: number
  createdAt: Date
  updatedAt: Date
}

export const birthdayOf = (row: Pick<PersonRow, "birthdayMonth" | "birthdayDay" | "birthdayYear">): Birthday | null =>
  row.birthdayMonth && row.birthdayDay ? { month: row.birthdayMonth, day: row.birthdayDay, year: row.birthdayYear } : null

/** The viewer's calendar day and zone: "today" depends on their zone, not the server's. */
export async function viewerClock() {
  // The session first: reading the clock before any request data breaks prerendering.
  const viewer = await requireViewer()
  return { timezone: viewer.timezone, ...ownerClock(viewer.timezone, new Date()) }
}

export function toItem(row: PersonRow, today: string, timezone: string): PersonItem {
  const birthday = birthdayOf(row)
  return {
    id: row.id,
    name: row.name,
    photoFileId: row.photoFileId,
    tags: row.tags,
    birthday,
    nextBirthday: birthday ? upcomingBirthday(birthday, today) : null,
    lastTalkedOn: row.lastTalkedOn,
    contactEveryDays: row.contactEveryDays,
    contact: contactStatus(
      { lastTalkedOn: row.lastTalkedOn, contactEveryDays: row.contactEveryDays, addedOn: ownerClock(timezone, row.createdAt).today },
      today,
    ),
    openGifts: Number(row.openGifts),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

/** Name, tags, notes and how to reach them (a phone number, a handle) contain the text. */
function matching(query: string) {
  const like = likeContains(query)
  return or(
    foldedLike(p.name, like),
    foldedLike(p.notes, like),
    sql`app.search_fold(array_to_string(${p.tags}, ' ')) like app.search_fold(${like})`,
    sql`exists (select 1 from jsonb_array_elements(${p.contacts}) c where app.search_fold(c->>'value') like app.search_fold(${like}) or app.search_fold(c->>'label') like app.search_fold(${like}))`,
  )!
}

/** The photo must be one of the viewer's own image files. */
async function checkPhoto(tx: Tx, fileId: string | null | undefined) {
  if (!fileId) return
  const [file] = await tx.select({ mime: filesFiles.mime }).from(filesFiles).where(eq(filesFiles.id, fileId))
  if (!file) throw new PeopleInputError("That photo no longer exists. Pick it again.")
  if (!file.mime.startsWith("image/") || file.mime === "image/svg+xml") throw new PeopleInputError("The photo needs to be a picture (JPEG, PNG, WebP).")
}

async function findRow(tx: Tx, id: string) {
  const [row] = await tx.select(columns).from(p).where(eq(p.id, id))
  return (row as PersonRow | undefined) ?? null
}

const giftColumns = { id: g.id, idea: g.idea, url: g.url, priceMinor: g.priceMinor, currency: g.currency, givenOn: g.givenOn, createdAt: g.createdAt }

type GiftRow = { id: string; idea: string; url: string | null; priceMinor: number | null; currency: string | null; givenOn: string | null; createdAt: Date }

const toGift = (row: GiftRow): Gift => ({
  id: row.id,
  idea: row.idea,
  url: row.url,
  price: row.priceMinor !== null && row.currency ? { minor: row.priceMinor, currency: row.currency } : null,
  givenOn: row.givenOn,
  createdAt: row.createdAt.toISOString(),
})

/** Ideas first (oldest first, the order they came up), then the given ones, latest first. */
export async function giftsOf(tx: Tx, personIds: string[]) {
  if (!personIds.length) return new Map<string, Gift[]>()
  const rows = await tx
    .select({ ...giftColumns, personId: g.personId })
    .from(g)
    .where(inArray(g.personId, personIds))
    .orderBy(sql`${g.givenOn} is not null`, desc(g.givenOn), asc(g.createdAt))
  const map = new Map<string, Gift[]>()
  for (const row of rows) map.set(row.personId, [...(map.get(row.personId) ?? []), toGift(row)])
  return map
}

async function detail(tx: Tx, id: string, today: string, timezone: string): Promise<PersonDetail | null> {
  const row = await findRow(tx, id)
  if (!row) return null
  const [extra] = await tx.select({ contacts: p.contacts, notes: p.notes }).from(p).where(eq(p.id, id))
  const [gifts, timeline, [total]] = await Promise.all([
    giftsOf(tx, [id]),
    tx
      .select({ id: i.id, day: i.day, note: i.note, createdAt: i.createdAt })
      .from(i)
      .where(eq(i.personId, id))
      .orderBy(desc(i.day), desc(i.createdAt))
      .limit(TIMELINE_SHOWN),
    tx.select({ n: sql<number>`count(*)::int` }).from(i).where(eq(i.personId, id)),
  ])
  return {
    ...toItem(row, today, timezone),
    today,
    contacts: extra!.contacts as ContactMethod[],
    notes: extra!.notes,
    gifts: gifts.get(id) ?? [],
    timeline: timeline.map((t): Interaction => ({ id: t.id, day: t.day, note: t.note, createdAt: t.createdAt.toISOString() })),
    timelineTotal: Number(total?.n ?? 0),
  }
}

/** Every person, A–Z (for the upcoming lists and osbot; RLS scopes it to the viewer). */
export async function allPeople(tx: Tx) {
  return (await tx.select(columns).from(p).orderBy(asc(p.name))) as PersonRow[]
}

function upcomingOf(rows: PersonRow[], days: number, today: string, timezone: string): Upcoming {
  const items = rows.map((row) => toItem(row, today, timezone))
  return {
    today,
    birthdays: items
      .filter((item): item is Upcoming["birthdays"][number] => item.nextBirthday !== null && item.nextBirthday.daysLeft <= days)
      .sort((a, b) => a.nextBirthday.daysLeft - b.nextBirthday.daysLeft || a.name.localeCompare(b.name)),
    overdue: items
      .filter((item) => isOverdue(item.contact))
      .sort((a, b) => b.contact.overdueDays! - a.contact.overdueDays! || a.name.localeCompare(b.name)),
  }
}

export async function upcomingFor(timezone: string, today: string, days: number) {
  return upcomingOf(await asViewer(allPeople), days, today, timezone)
}

function isCheckViolation(error: unknown) {
  const e = error as { code?: string; cause?: { code?: string } }
  return e.code === "23514" || e.cause?.code === "23514"
}

/** Inserts a timeline entry unless an identical one (same day and note) is there already. */
async function logInteraction(tx: Tx, personId: string, day: string, note: string) {
  const [same] = await tx
    .select({ id: i.id })
    .from(i)
    .where(and(eq(i.personId, personId), eq(i.day, day), eq(i.note, note)))
  if (same) return { id: same.id, added: false }
  const [row] = await tx.insert(i).values({ personId, day, note }).returning({ id: i.id })
  return { id: row!.id, added: true }
}

const NO_SUCH_PERSON = "That person isn't in People anymore."

export const actions = {
  list: defineAction({
    description:
      "The user's people (private personal CRM), A–Z: name, tags (family, friends, work…), birthday (day, month, optional year) with the next one and the age, when they last talked, how often they want to be in touch (contactEveryDays, null = no cadence) and whether that's overdue, and how many gift ideas are open. Optionally filtered by text (name, tags, notes, contacts) and by one tag.",
    kind: "read",
    input: listPeopleInput,
    handler: async ({ query, tag, limit }): Promise<PeopleList> => {
      const { today, timezone } = await viewerClock()
      return asViewer(async (tx) => {
        const where: SQL[] = []
        if (query) where.push(matching(query))
        if (tag) where.push(sql`${tag} = any(${p.tags})`)
        const rows = (await tx
          .select(columns)
          .from(p)
          .where(where.length ? and(...where) : undefined)
          .orderBy(asc(p.name))
          .limit(limit)) as PersonRow[]
        return { today, people: rows.map((row) => toItem(row, today, timezone)) }
      })
    },
  }),
  get: defineAction({
    description:
      "One person with everything: tags, birthday, how to reach them (phone, Telegram, email, socials…), notes, gift ideas (idea, link, price, given on), and the contact timeline (newest first). Null if they don't exist.",
    kind: "read",
    input: personIdInput,
    handler: async ({ id }): Promise<PersonDetail | null> => {
      const { today, timezone } = await viewerClock()
      return asViewer((tx) => detail(tx, id, today, timezone))
    },
  }),
  upcoming: defineAction({
    description:
      "What's coming up: birthdays within the next `days` days (default 30, soonest first, with the age they turn when the year is known) and people overdue for contact per their cadence (most overdue first).",
    kind: "read",
    input: upcomingInput,
    handler: async ({ days }): Promise<Upcoming> => {
      const { today, timezone } = await viewerClock()
      return upcomingFor(timezone, today, days)
    },
  }),
  birthdays: defineAction({
    description: "Every birthday from `from` to `to` (YYYY-MM-DD, inclusive; up to a year apart), by date: the person, the day and the age they turn when known.",
    kind: "read",
    input: birthdaysInput,
    handler: async ({ from, to }): Promise<BirthdayOccurrence[]> => {
      const rows = await asViewer((tx) =>
        tx
          .select({ id: p.id, name: p.name, birthdayMonth: p.birthdayMonth, birthdayDay: p.birthdayDay, birthdayYear: p.birthdayYear })
          .from(p)
          .where(isNotNull(p.birthdayMonth))
          .orderBy(asc(p.name)),
      )
      return rows
        .flatMap((row) => {
          const birthday = birthdayOf(row)
          if (!birthday) return []
          return birthdaysBetween(birthday, from, to).map((date) => ({ personId: row.id, name: row.name, date, age: ageOn(birthday, date) }))
        })
        .sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name))
    },
  }),
  tags: defineAction({
    description: "Every tag in use on people, most used first, with how many people have it.",
    kind: "read",
    input: z.object({}),
    handler: async (): Promise<{ tag: string; count: number }[]> =>
      asViewer(async (tx) => {
        const rows = (await tx.execute(
          sql`select t as tag, count(*)::int as count from ${p}, unnest(${p.tags}) as t group by t order by count(*) desc, t`,
        )) as unknown as { tag: string; count: number }[]
        return rows.map((r) => ({ tag: r.tag, count: Number(r.count) }))
      }),
  }),
  create: defineAction({
    description:
      "Add a person: name, optional tags (lower case: family, friends, work…), birthday ({ month, day, year | null }), how to reach them (a list of { kind: phone | telegram | whatsapp | email | instagram | linkedin | website | other, value, label }), how often to stay in touch (contactEveryDays: 7, 14, 30, 91, 365… or null), notes, a photo (an image file id from Files) and when you last talked (lastTalkedOn, starts the timeline).",
    kind: "write",
    input: createPersonInput,
    handler: async ({ lastTalkedOn, birthday, ...fields }): Promise<PersonDetail> => {
      const { today, timezone } = await viewerClock()
      if (lastTalkedOn && lastTalkedOn > today) throw new PeopleInputError("The last conversation can't be in the future.")
      return asViewer(async (tx) => {
        await checkPhoto(tx, fields.photoFileId)
        try {
          const [row] = await tx
            .insert(p)
            .values({
              ...fields,
              birthdayMonth: birthday?.month ?? null,
              birthdayDay: birthday?.day ?? null,
              birthdayYear: birthday?.year ?? null,
            })
            .returning({ id: p.id })
          if (lastTalkedOn) await logInteraction(tx, row!.id, lastTalkedOn, "")
          return (await detail(tx, row!.id, today, timezone))!
        } catch (error) {
          if (isCheckViolation(error)) throw new PeopleInputError("Check the birthday and the other fields: something is out of range.")
          throw error
        }
      })
    },
  }),
  update: defineAction({
    description:
      "Change a person: only the fields given change. `contacts` and `tags`, when given, replace the whole list; birthday null clears it; photoFileId null removes the photo (the file stays in Files). To log a conversation use talked; gift ideas have their own actions.",
    kind: "write",
    input: updatePersonInput,
    handler: async ({ id, birthday, ...fields }): Promise<PersonDetail> => {
      const { today, timezone } = await viewerClock()
      return asViewer(async (tx) => {
        const set: Partial<typeof p.$inferInsert> = {}
        if (fields.name !== undefined) set.name = fields.name
        if (fields.tags !== undefined) set.tags = fields.tags
        if (fields.contacts !== undefined) set.contacts = fields.contacts
        if (fields.contactEveryDays !== undefined) set.contactEveryDays = fields.contactEveryDays
        if (fields.notes !== undefined) set.notes = fields.notes
        if (fields.photoFileId !== undefined) {
          await checkPhoto(tx, fields.photoFileId)
          set.photoFileId = fields.photoFileId
        }
        if (birthday !== undefined) {
          set.birthdayMonth = birthday?.month ?? null
          set.birthdayDay = birthday?.day ?? null
          set.birthdayYear = birthday?.year ?? null
        }
        try {
          const updated = Object.keys(set).length
            ? await tx.update(p).set(set).where(eq(p.id, id)).returning({ id: p.id })
            : await tx.select({ id: p.id }).from(p).where(eq(p.id, id))
          if (!updated.length) throw new PeopleInputError(NO_SUCH_PERSON)
        } catch (error) {
          if (isCheckViolation(error)) throw new PeopleInputError("Check the birthday and the other fields: something is out of range.")
          throw error
        }
        return (await detail(tx, id, today, timezone))!
      })
    },
  }),
  delete: defineAction({
    description: "Permanently delete a person with their gift ideas and timeline. Their photo stays in Files.",
    kind: "write",
    input: personIdInput,
    handler: async ({ id }) =>
      asViewer(async (tx) => {
        const deleted = await tx.delete(p).where(eq(p.id, id)).returning({ id: p.id })
        return { deleted: deleted.length }
      }),
  }),
  talked: defineAction({
    description:
      "Log that the user was in touch with a person (\"Talked today\"): on `day` (default today, not in the future) with an optional one-line note. It becomes their last contact and resets the cadence. Logging the same day and note twice adds nothing.",
    kind: "write",
    input: talkedInput,
    handler: async ({ id, day, note }): Promise<{ interaction: Interaction; added: boolean; person: PersonItem }> => {
      const { today, timezone } = await viewerClock()
      const on = day ?? today
      if (on > today) throw new PeopleInputError("That day is still to come.")
      return asViewer(async (tx) => {
        if (!(await findRow(tx, id))) throw new PeopleInputError(NO_SUCH_PERSON)
        const logged = await logInteraction(tx, id, on, note)
        const [row] = await tx.select({ id: i.id, day: i.day, note: i.note, createdAt: i.createdAt }).from(i).where(eq(i.id, logged.id))
        const person = toItem((await findRow(tx, id))!, today, timezone)
        return { interaction: { ...row!, createdAt: row!.createdAt.toISOString() }, added: logged.added, person }
      })
    },
  }),
  deleteInteraction: defineAction({
    description: "Remove one entry from a person's contact timeline (last contact then falls back to the entry before it).",
    kind: "write",
    input: interactionIdInput,
    handler: async ({ id }) =>
      asViewer(async (tx) => {
        const deleted = await tx.delete(i).where(eq(i.id, id)).returning({ id: i.id })
        return { deleted: deleted.length }
      }),
  }),
  addGift: defineAction({
    description: "Add a gift idea for a person: the idea, optionally a link (https://…) and a price ({ minor: amount in cents, currency: \"CZK\" }).",
    kind: "write",
    input: addGiftInput,
    handler: async ({ personId, idea, url, price }): Promise<Gift> =>
      asViewer(async (tx) => {
        if (!(await findRow(tx, personId))) throw new PeopleInputError(NO_SUCH_PERSON)
        const [row] = await tx
          .insert(g)
          .values({ personId, idea, url, priceMinor: price?.minor ?? null, currency: price?.currency ?? null })
          .returning(giftColumns)
        return toGift(row!)
      }),
  }),
  updateGift: defineAction({
    description:
      "Change a gift idea: only the fields given change. givenOn (YYYY-MM-DD) marks it given on that day; null turns it back into an idea; price null clears the price.",
    kind: "write",
    input: updateGiftInput,
    handler: async ({ id, idea, url, price, givenOn }): Promise<Gift> =>
      asViewer(async (tx) => {
        const set: Partial<typeof g.$inferInsert> = {}
        if (idea !== undefined) set.idea = idea
        if (url !== undefined) set.url = url
        if (price !== undefined) {
          set.priceMinor = price?.minor ?? null
          set.currency = price?.currency ?? null
        }
        if (givenOn !== undefined) set.givenOn = givenOn
        const rows = Object.keys(set).length
          ? await tx.update(g).set(set).where(eq(g.id, id)).returning(giftColumns)
          : await tx.select(giftColumns).from(g).where(eq(g.id, id))
        if (!rows[0]) throw new PeopleInputError("That gift idea isn't there anymore.")
        return toGift(rows[0])
      }),
  }),
  deleteGift: defineAction({
    description: "Delete a gift idea.",
    kind: "write",
    input: giftIdInput,
    handler: async ({ id }) =>
      asViewer(async (tx) => {
        const deleted = await tx.delete(g).where(eq(g.id, id)).returning({ id: g.id })
        return { deleted: deleted.length }
      }),
  }),
}

