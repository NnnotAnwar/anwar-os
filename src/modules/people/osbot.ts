import "server-only"
import { inArray } from "drizzle-orm"
import { z } from "zod"
import { asViewer } from "@/core/auth"
import { peoplePeople as p, type ContactMethod } from "@/db/schema"
import { formatMoney } from "@/modules/budget/lib/money"
import { deliveredKeys, recordDeliveries } from "@/modules/osbot/deliveries"
import { dailySlot } from "@/modules/osbot/lib/schedule"
import { actions, allPeople, giftsOf, PeopleInputError, toItem } from "./actions"
import { formatBirthday } from "./lib/birthdays"
import { cadenceLabel, lastTalkedLabel } from "./lib/cadence"
import { formatDate, formatShortDate, formatWeekdayDate, isIsoDay, isoWeekday, mondayOf, ownerClock } from "./lib/dates"
import { contactEmoji, contactHref, contactKindLabels } from "./lib/reach"
import { BIRTHDAY_KEY, BIRTHDAY_TIME, candidateKeys, dueBirthdays, NUDGE_TIME, NUDGE_WEEKDAY } from "./lib/reminders"
import type { Gift, PersonDetail, PersonItem } from "./schema"

// What osbot needs from People: birthday cards (10:00 three days before and
// on the day, with the gift ideas), the Saturday "time to catch up" card,
// "Talked today" from a button, and /people <name>. Runs inside actAs(owner)
// (the osbot API wrapper), so RLS scopes everything to the owner. The
// schedules themselves are pure: lib/reminders.ts. Nothing here ever reaches
// inline mode (src/modules/osbot/lib/inline.ts has no people source).

function baseUrl() {
  return (process.env.BETTER_AUTH_URL ?? "").replace(/\/+$/, "")
}

const personUrl = (id: string) => `${baseUrl()}/app/people/${id}`
const peopleUrl = () => `${baseUrl()}/app/people`

/** Gift ideas in a card: at most this many. */
const GIFTS_SHOWN = 5
/** The nudge lists at most this many people (most overdue first). */
const NUDGE_SHOWN = 8

export type BotGift = { idea: string; url: string | null; price: string | null }

const botGift = (gift: Gift): BotGift => ({
  idea: gift.idea,
  url: gift.url,
  price: gift.price ? formatMoney(gift.price.minor, gift.price.currency) : null,
})

// ---------------------------------------------------------------------------
// Birthday reminders
// ---------------------------------------------------------------------------

export type BirthdayCard = {
  id: string
  name: string
  /** The birthday (YYYY-MM-DD) and "Thu 24 Dec". */
  date: string
  dateLabel: string
  /** 3 or 0. */
  stage: number
  daysLeft: number
  age: number | null
  late: boolean
  /** Open gift ideas, oldest first (the first GIFTS_SHOWN). */
  gifts: BotGift[]
  giftsMore: number
  /** What people/birthdays/ack takes once sent. */
  key: string
  url: string
}

export type BirthdaysDue = { today: string; time: string; reminderTime: string; items: BirthdayCard[]; url: string }

/** The birthday cards due now that osbot hasn't sent yet. Nothing is marked sent until birthdays/ack. */
export async function birthdaysDue(timezone: string, now = new Date()): Promise<BirthdaysDue> {
  const clock = ownerClock(timezone, now)
  const rows = await asViewer(allPeople)
  const people = rows.map((row) => toItem(row, clock.today, timezone))
  const sent = await deliveredKeys("birthday", people.flatMap((person) => candidateKeys(person, clock.today)))
  const due = dueBirthdays(people, clock, sent)
  const gifts = await asViewer((tx) => giftsOf(tx, due.map((d) => d.id)))
  const items = due.map(({ person, ...d }): BirthdayCard => {
    const open = (gifts.get(d.id) ?? []).filter((g) => !g.givenOn)
    return {
      id: d.id,
      name: person.name,
      date: d.date,
      dateLabel: formatWeekdayDate(d.date),
      stage: d.stage,
      daysLeft: d.daysLeft,
      age: d.age,
      late: d.late,
      gifts: open.slice(0, GIFTS_SHOWN).map(botGift),
      giftsMore: Math.max(0, open.length - GIFTS_SHOWN),
      key: d.key,
      url: personUrl(d.id),
    }
  })
  return { ...clock, reminderTime: BIRTHDAY_TIME, items, url: peopleUrl() }
}

export const ackBirthdaysInput = z.object({
  keys: z.array(z.string().regex(BIRTHDAY_KEY, "Expected <person id>:<birthday>:<3|0>.")).min(1).max(200),
})

/** Records cards as sent. Keys of people the owner can't see are skipped; repeats are no-ops. */
export async function ackBirthdays({ keys }: z.infer<typeof ackBirthdaysInput>): Promise<{ acked: number }> {
  const idOf = (key: string) => BIRTHDAY_KEY.exec(key)![1]!
  const ids = [...new Set(keys.map(idOf))]
  const visible = await asViewer((tx) => tx.select({ id: p.id }).from(p).where(inArray(p.id, ids)))
  const mine = new Set(visible.map((v) => v.id))
  return { acked: await recordDeliveries("birthday", keys.filter((k) => mine.has(idOf(k)))) }
}

// ---------------------------------------------------------------------------
// The weekly "time to catch up" nudge
// ---------------------------------------------------------------------------

export type NudgePerson = {
  id: string
  name: string
  /** "Talked 45 days ago" / "No conversation logged yet". */
  last: string
  /** "every month". */
  cadence: string
  overdueDays: number
  url: string
}

export type NudgeDue = {
  due: boolean
  /** The week's Monday: what people/nudge/ack takes. */
  week: string
  time: string
  people: NudgePerson[]
  /** Overdue in all, when more than listed. */
  total: number
  url: string
}

/**
 * Whether the Saturday nudge should go out now: Saturday from NUDGE_TIME
 * (owner's clock) until the 3-hour cut-off, not sent yet this week, and only
 * when someone is overdue. Nothing is marked sent until nudge/ack.
 */
export async function nudgeDue(timezone: string, now = new Date()): Promise<NudgeDue> {
  const slot = dailySlot(now, timezone, NUDGE_TIME)
  const week = mondayOf(slot.date)
  const none: NudgeDue = { due: false, week, time: NUDGE_TIME, people: [], total: 0, url: peopleUrl() }
  if (slot.state !== "due" || isoWeekday(slot.date) !== NUDGE_WEEKDAY) return none
  if ((await deliveredKeys("people-nudge", [week])).has(week)) return none
  const { today } = ownerClock(timezone, now)
  const rows = await asViewer(allPeople)
  const overdue = rows
    .map((row) => toItem(row, today, timezone))
    .filter((person) => person.contact.overdueDays !== null)
    .sort((a, b) => b.contact.overdueDays! - a.contact.overdueDays! || a.name.localeCompare(b.name))
  if (!overdue.length) return none
  return {
    ...none,
    due: true,
    people: overdue.slice(0, NUDGE_SHOWN).map((person) => ({
      id: person.id,
      name: person.name,
      last: lastTalkedLabel(person.contact.daysSince),
      cadence: cadenceLabel(person.contactEveryDays!),
      overdueDays: person.contact.overdueDays!,
      url: personUrl(person.id),
    })),
    total: overdue.length,
  }
}

export const ackNudgeInput = z.object({
  week: z.string().refine((v) => isIsoDay(v) && isoWeekday(v) === 1, "Pass the week's Monday."),
})

export async function ackNudge({ week }: z.infer<typeof ackNudgeInput>) {
  return { acked: await recordDeliveries("people-nudge", [week]) }
}

// ---------------------------------------------------------------------------
// Talked today (a button on the cards) and /people <name>
// ---------------------------------------------------------------------------

export const talkedFromBotInput = z.object({ id: z.uuid(), note: z.string().trim().max(280).default("") })

export async function talkedFromBot(input: z.infer<typeof talkedFromBotInput>) {
  const result = await actions.talked.handler(input)
  return { id: result.person.id, name: result.person.name, added: result.added, last: lastTalkedLabel(result.person.contact.daysSince) }
}

export type BotContact = { kind: string; label: string; emoji: string; value: string; href: string | null }

export type BotPerson = {
  id: string
  name: string
  tags: string[]
  /** "24 Dec 1996" and "in 3 days · turns 30", when there is a birthday. */
  birthday: { label: string; date: string; dateLabel: string; daysLeft: number; age: number | null } | null
  /** "Talked 12 days ago". */
  last: string
  lastOn: string | null
  cadence: string | null
  overdueDays: number | null
  contacts: BotContact[]
  gifts: BotGift[]
  giftsMore: number
  /** The first lines of the notes (the card cuts them). */
  notes: string
  /** The latest timeline notes, newest first. */
  recent: { day: string; dayLabel: string; note: string }[]
  url: string
}

const botContact = (c: ContactMethod): BotContact => {
  const href = contactHref(c)
  // Telegram buttons only take http(s) and tg: links; tel: and mailto: stay as text.
  return { kind: c.kind, label: c.label || contactKindLabels[c.kind], emoji: contactEmoji[c.kind], value: c.value, href: href && /^https:\/\//.test(href) ? href : null }
}

function botPerson(person: PersonDetail): BotPerson {
  const open = person.gifts.filter((g) => !g.givenOn)
  return {
    id: person.id,
    name: person.name,
    tags: person.tags,
    birthday:
      person.birthday && person.nextBirthday
        ? {
            label: formatBirthday(person.birthday),
            date: person.nextBirthday.date,
            dateLabel: formatWeekdayDate(person.nextBirthday.date),
            daysLeft: person.nextBirthday.daysLeft,
            age: person.nextBirthday.age,
          }
        : null,
    last: lastTalkedLabel(person.contact.daysSince),
    lastOn: person.lastTalkedOn ? formatDate(person.lastTalkedOn) : null,
    cadence: person.contactEveryDays ? cadenceLabel(person.contactEveryDays) : null,
    overdueDays: person.contact.overdueDays,
    contacts: person.contacts.map(botContact),
    gifts: open.slice(0, GIFTS_SHOWN).map(botGift),
    giftsMore: Math.max(0, open.length - GIFTS_SHOWN),
    notes: person.notes.trim().slice(0, 600),
    recent: person.timeline
      .filter((t) => t.note)
      .slice(0, 3)
      .map((t) => ({ day: t.day, dayLabel: formatShortDate(t.day), note: t.note })),
    url: personUrl(person.id),
  }
}

/** Matches listed when more than one person fits. */
const LOOKUP_LISTED = 8

export const lookupInput = z.object({ q: z.string().trim().max(100, "That's too long to look for.").default("") })

export type LookupSummary = { id: string; name: string; meta: string | null; url: string }

export type Lookup =
  | { kind: "person"; query: string; person: BotPerson }
  | { kind: "matches"; query: string; people: LookupSummary[]; more: boolean; url: string }
  | { kind: "overview"; today: string; birthdays: LookupSummary[]; overdue: LookupSummary[]; total: number; url: string }

const summary = (person: PersonItem, meta: string | null): LookupSummary => ({ id: person.id, name: person.name, meta, url: personUrl(person.id) })

/**
 * /people <name>: one person's card when exactly one matches (or one is named
 * exactly), otherwise the matches to pick from. Without a name: birthdays in
 * the next 30 days and who is overdue.
 */
export async function lookup({ q }: z.infer<typeof lookupInput>): Promise<Lookup> {
  if (!q) {
    const upcoming = await actions.upcoming.handler({ days: 30 })
    const total = await asViewer((tx) => tx.$count(p))
    return {
      kind: "overview",
      today: upcoming.today,
      birthdays: upcoming.birthdays.map((person) =>
        summary(
          person,
          [formatWeekdayDate(person.nextBirthday.date), person.nextBirthday.age !== null ? `turns ${person.nextBirthday.age}` : null]
            .filter(Boolean)
            .join(" · "),
        ),
      ),
      overdue: upcoming.overdue.map((person) => summary(person, `${lastTalkedLabel(person.contact.daysSince)} · ${cadenceLabel(person.contactEveryDays!)}`)),
      total,
      url: peopleUrl(),
    }
  }
  const { people } = await actions.list.handler({ query: q, limit: LOOKUP_LISTED + 1 })
  const exact = people.filter((person) => person.name.toLowerCase() === q.toLowerCase())
  const pick = people.length === 1 ? people[0] : exact.length === 1 ? exact[0] : null
  if (pick) {
    const person = await actions.get.handler({ id: pick.id })
    if (!person) throw new PeopleInputError("That person isn't in People anymore.")
    return { kind: "person", query: q, person: botPerson(person) }
  }
  return {
    kind: "matches",
    query: q,
    people: people.slice(0, LOOKUP_LISTED).map((person) => summary(person, person.tags.join(", ") || null)),
    more: people.length > LOOKUP_LISTED,
    url: peopleUrl(),
  }
}

export const personInput = z.object({ id: z.uuid() })

/** One person's /people card by id (a button on the matches list). */
export async function personCard({ id }: z.infer<typeof personInput>): Promise<Lookup> {
  const person = await actions.get.handler({ id })
  if (!person) throw new PeopleInputError("That person isn't in People anymore.")
  return { kind: "person", query: person.name, person: botPerson(person) }
}
