// People: RLS on people_people, people_gifts and people_interactions, the
// module actions (people, gift ideas, "Talked today", upcoming, birthdays for
// the calendar) and osbot's side (/api/internal/osbot/people/*): birthday
// cards going out once (3 days before, late, on the day), the Saturday nudge,
// Talked today from a button and /people. `pnpm test:db`.
import { randomBytes } from "node:crypto"
import postgres from "postgres"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { signedHeaders } from "@/modules/osbot/signature"

// The handlers start with `await connection()`; outside Next it is stubbed.
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: vi.fn(async () => {}),
}))

const SECRET = `people-test-${randomBytes(24).toString("hex")}`
process.env.OSBOT_API_SECRET = SECRET
process.env.BETTER_AUTH_URL ??= "http://127.0.0.1:3303"

const routes = await import("@/modules/people/osbot-routes")
const bot = await import("@/modules/people/osbot")
const { actions, PeopleInputError } = await import("@/modules/people/actions")
const { actAs, loadViewer } = await import("@/core/auth")

const admin = postgres(process.env.MIGRATION_DATABASE_URL!, { max: 1, onnotice: () => {} })
const app = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} })

const run = randomBytes(4).toString("hex")
const alice = `test-people-alice-${run}`
const bob = `test-people-bob-${run}`
const marker = `ppl-${run}`
const TZ = "Europe/Prague"

function as<T>(viewer: string | null, fn: (sql: postgres.TransactionSql) => Promise<T>) {
  return app.begin(async (sql) => {
    if (viewer) await sql`select set_config('app.user_id', ${viewer}, true)`
    return fn(sql)
  }) as Promise<T>
}

async function pgError(promise: Promise<unknown>) {
  try {
    await promise
  } catch (e) {
    return (e as { code?: string }).code
  }
  return null
}

type Handler = (request: Request) => Promise<Response>

async function call(handler: Handler, method: "GET" | "POST", path: string, body?: unknown) {
  const raw = body === undefined ? "" : JSON.stringify(body)
  const response = await handler(
    new Request(`http://127.0.0.1:3303${path}`, {
      method,
      headers: { "content-type": "application/json", ...signedHeaders(SECRET, { method, path, body: raw }) },
      body: method === "POST" ? raw : undefined,
    }),
  )
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: response.status, json: (await response.json()) as Record<string, any> }
}

async function insertFile(owner: string, name: string, mime = "image/jpeg") {
  const [row] = await as(owner, (sql) => sql<{ id: string }[]>`
    insert into files_files (name, size_bytes, mime, storage_key)
    values (${name}, 1234, ${mime}, ${`${owner}/${crypto.randomUUID()}`}) returning id`)
  return row!.id
}

let alicePerson = ""
let bobPerson = ""
let aliceFile = ""
let bobFile = ""

beforeAll(async () => {
  for (const id of [alice, bob]) {
    await admin`
      insert into auth."user" (id, name, email, email_verified)
      values (${id}, ${id}, ${`${id}@test.local`}, true)`
  }
  ;[{ id: alicePerson }] = await as(alice, (sql) => sql<{ id: string }[]>`
    insert into people_people (name, birthday_month, birthday_day) values (${`Mum ${marker}`}, 3, 8) returning id`)
  ;[{ id: bobPerson }] = await as(bob, (sql) => sql<{ id: string }[]>`
    insert into people_people (name) values (${`Bob's friend ${marker}`}) returning id`)
  aliceFile = await insertFile(alice, `mum-${marker}.jpg`)
  bobFile = await insertFile(bob, `friend-${marker}.jpg`)
})

afterAll(async () => {
  await admin`delete from auth."user" where id in (${alice}, ${bob})`
  await admin`delete from people_people where name like ${`%${marker}%`}`
  await Promise.all([admin.end(), app.end()])
})

describe("people RLS", () => {
  it("creates a person for the viewer with empty defaults", async () => {
    const [row] = await as(alice, (sql) => sql`
      select owner_id, tags, contacts, notes, contact_every_days, birthday_year from people_people where id = ${alicePerson}`)
    expect(row).toEqual({ owner_id: alice, tags: [], contacts: [], notes: "", contact_every_days: null, birthday_year: null })
  })

  it("hides one user's people, gift ideas and timeline from another and from anonymous sessions", async () => {
    await as(alice, async (sql) => {
      await sql`insert into people_gifts (person_id, idea) values (${alicePerson}, 'Scarf')`
      await sql`insert into people_interactions (person_id, day, note) values (${alicePerson}, current_date, 'Called')`
    })
    const bobSees = await as(bob, (sql) => sql`
      select (select count(*)::int from people_people where owner_id = ${alice}) as people,
             (select count(*)::int from people_gifts where owner_id = ${alice}) as gifts,
             (select count(*)::int from people_interactions where owner_id = ${alice}) as timeline`)
    expect(bobSees[0]).toEqual({ people: 0, gifts: 0, timeline: 0 })
    const anon = await as(null, (sql) => sql`
      select (select count(*)::int from people_people) + (select count(*)::int from people_gifts)
           + (select count(*)::int from people_interactions) as n`)
    expect(anon[0]!.n).toBe(0)
  })

  it("never lets anyone else change or delete the owner's people", async () => {
    const result = await as(bob, async (sql) => ({
      renamed: (await sql`update people_people set name = 'x' where id = ${alicePerson}`).count,
      deleted: (await sql`delete from people_people where id = ${alicePerson}`).count,
      gifts: (await sql`delete from people_gifts where person_id = ${alicePerson}`).count,
      timeline: (await sql`delete from people_interactions where person_id = ${alicePerson}`).count,
    }))
    expect(result).toEqual({ renamed: 0, deleted: 0, gifts: 0, timeline: 0 })
    expect(await pgError(as(bob, (sql) => sql`insert into people_people (owner_id, name) values (${alice}, 'x')`))).toBe("42501")
  })

  it("refuses gift ideas and timeline entries on someone else's person", async () => {
    expect(await pgError(as(alice, (sql) => sql`insert into people_gifts (person_id, idea) values (${bobPerson}, 'x')`))).toBe("23503")
    expect(await pgError(as(alice, (sql) => sql`insert into people_interactions (person_id, day) values (${bobPerson}, current_date)`))).toBe("23503")
  })

  it("takes the owner's own photo only", async () => {
    await as(alice, (sql) => sql`update people_people set photo_file_id = ${aliceFile} where id = ${alicePerson}`)
    expect(await pgError(as(alice, (sql) => sql`update people_people set photo_file_id = ${bobFile} where id = ${alicePerson}`))).toBe("42501")
    expect(await pgError(as(alice, (sql) => sql`insert into people_people (name, photo_file_id) values ('x', ${bobFile})`))).toBe("42501")
  })

  it("checks birthdays, gift prices and links", async () => {
    expect(await pgError(as(alice, (sql) => sql`insert into people_people (name, birthday_month) values ('x', 13)`))).toBe("23514")
    expect(await pgError(as(alice, (sql) => sql`insert into people_people (name, birthday_month, birthday_day) values ('x', 2, 31)`))).toBe("23514")
    expect(await pgError(as(alice, (sql) => sql`insert into people_gifts (person_id, idea, price_minor) values (${alicePerson}, 'x', 100)`))).toBe("23514")
    expect(await pgError(as(alice, (sql) => sql`insert into people_gifts (person_id, idea, url) values (${alicePerson}, 'x', 'javascript:alert(1)')`))).toBe(
      "23514",
    )
  })

  it("deleting a person takes their gift ideas and timeline, not their photo", async () => {
    const [{ id }] = await as(alice, (sql) => sql<{ id: string }[]>`
      insert into people_people (name, photo_file_id) values (${`Gone ${marker}`}, ${aliceFile}) returning id`)
    await as(alice, async (sql) => {
      await sql`insert into people_gifts (person_id, idea) values (${id}, 'x')`
      await sql`insert into people_interactions (person_id, day) values (${id}, current_date)`
      await sql`delete from people_people where id = ${id}`
    })
    const [left] = await admin`
      select (select count(*)::int from people_gifts where person_id = ${id}) + (select count(*)::int from people_interactions where person_id = ${id}) as rows,
             (select count(*)::int from files_files where id = ${aliceFile}) as file`
    expect(left).toEqual({ rows: 0, file: 1 })
  })

  it("accepts the 'birthday' and 'people-nudge' kinds in osbot_deliveries", async () => {
    await as(alice, async (sql) => {
      await sql`insert into osbot_deliveries (kind, key) values ('birthday', ${`${alicePerson}:2027-03-08:3`})`
      await sql`insert into osbot_deliveries (kind, key) values ('people-nudge', '2026-12-14')`
    })
    const [row] = await admin`select count(*)::int as n from osbot_deliveries where owner_id = ${alice} and kind in ('birthday', 'people-nudge')`
    expect(row!.n).toBe(2)
    await admin`delete from osbot_deliveries where owner_id = ${alice}`
  })
})

describe("people actions (as a signed-in viewer)", () => {
  const asAlice = async <T>(fn: () => Promise<T>) => actAs((await loadViewer(alice))!, fn)
  let anna = ""

  it("creates with everything, finds by name, tag or contact, never Bob's", async () => {
    const created = await asAlice(() =>
      // Parsed like every caller does (tags are normalised by the schema).
      actions.create.handler(actions.create.input.parse({
        name: `Anna ${marker}`,
        tags: ["Friends", "climbing", "friends"],
        birthday: { month: 12, day: 24, year: 1996 },
        contacts: [{ kind: "telegram", value: "@anna_n", label: "" }],
        contactEveryDays: 14,
        notes: "Met at the meetup",
        photoFileId: null,
        lastTalkedOn: "2026-01-10",
      })),
    )
    anna = created.id
    expect(created).toMatchObject({ tags: ["friends", "climbing"], birthday: { month: 12, day: 24, year: 1996 }, lastTalkedOn: "2026-01-10" })
    expect(created.timeline).toHaveLength(1)

    for (const query of [`anna ${marker}`, "anna_n", "climbing"]) {
      const { people } = await asAlice(() => actions.list.handler({ query, limit: 50 }))
      expect(people.map((x) => x.id)).toContain(anna)
    }
    const { people } = await asAlice(() => actions.list.handler({ query: marker, limit: 50 }))
    expect(people.map((x) => x.id)).not.toContain(bobPerson)
    expect(await asAlice(() => actions.get.handler({ id: bobPerson }))).toBeNull()
  })

  it("won't take Bob's photo or a birthday that doesn't exist", async () => {
    await expect(asAlice(() => actions.update.handler({ id: anna, photoFileId: bobFile }))).rejects.toBeInstanceOf(PeopleInputError)
    await expect(asAlice(() => actions.update.handler({ id: bobPerson, notes: "x" }))).rejects.toBeInstanceOf(PeopleInputError)
    const photo = await asAlice(() => actions.update.handler({ id: anna, photoFileId: aliceFile }))
    expect(photo).toMatchObject({ photoFileId: aliceFile, notes: "Met at the meetup" })
  })

  it("Talked today: logs once per day and note, never in the future, not on Bob's people", async () => {
    const first = await asAlice(() => actions.talked.handler({ id: anna, note: "Coffee" }))
    expect(first.added).toBe(true)
    expect(first.person.contact.daysSince).toBe(0)
    const again = await asAlice(() => actions.talked.handler({ id: anna, note: "Coffee" }))
    expect(again).toMatchObject({ added: false, interaction: { id: first.interaction.id } })
    await expect(asAlice(() => actions.talked.handler({ id: anna, day: "2999-01-01", note: "" }))).rejects.toThrow(/still to come/)
    await expect(asAlice(() => actions.talked.handler({ id: bobPerson, note: "" }))).rejects.toBeInstanceOf(PeopleInputError)

    expect(await asAlice(() => actions.deleteInteraction.handler({ id: first.interaction.id }))).toEqual({ deleted: 1 })
    const back = await asAlice(() => actions.get.handler({ id: anna }))
    expect(back!.lastTalkedOn).toBe("2026-01-10")
  })

  it("keeps gift ideas with prices, marks them given and back", async () => {
    const gift = await asAlice(() =>
      actions.addGift.handler({ personId: anna, idea: "Chalk bag", url: "https://shop.example/chalk", price: { minor: 45000, currency: "CZK" } }),
    )
    expect(gift).toMatchObject({ idea: "Chalk bag", price: { minor: 45000, currency: "CZK" }, givenOn: null })
    const given = await asAlice(() => actions.updateGift.handler({ id: gift.id, givenOn: "2026-12-01" }))
    expect(given.givenOn).toBe("2026-12-01")
    const { people } = await asAlice(() => actions.list.handler({ query: `anna ${marker}`, limit: 5 }))
    expect(people[0]!.openGifts).toBe(0)
    await asAlice(() => actions.updateGift.handler({ id: gift.id, givenOn: null }))
    await expect(asAlice(() => actions.addGift.handler({ personId: bobPerson, idea: "x", url: null, price: null }))).rejects.toBeInstanceOf(PeopleInputError)
  })

  it("lists birthdays across the new year for the calendar, with the age they turn", async () => {
    const list = await asAlice(() => actions.birthdays.handler({ from: "2026-12-20", to: "2027-03-10" }))
    const mine = list.filter((b) => b.name.includes(marker))
    expect(mine).toEqual([
      { personId: anna, name: `Anna ${marker}`, date: "2026-12-24", age: 30 },
      { personId: alicePerson, name: `Mum ${marker}`, date: "2027-03-08", age: null },
    ])
  })

  it("puts the overdue and the soon-to-be-celebrated in upcoming", async () => {
    const upcoming = await asAlice(() => actions.upcoming.handler({ days: 366 }))
    expect(upcoming.birthdays.map((x) => x.id)).toEqual(expect.arrayContaining([anna, alicePerson]))
    // Every 2 weeks, last talked in January.
    expect(upcoming.overdue.map((x) => x.id)).toContain(anna)
  })
})

describe("osbot people (as the owner)", () => {
  const asAlice = async <T>(fn: () => Promise<T>) => actAs((await loadViewer(alice))!, fn)
  // 10:30 in Prague, three days before Dec 24.
  const threeDaysBefore = new Date("2026-12-21T09:30:00Z")
  let ben = ""
  let carl = ""

  beforeAll(async () => {
    ;[{ id: ben }] = await as(alice, (sql) => sql<{ id: string }[]>`
      insert into people_people (name, birthday_month, birthday_day, contact_every_days) values (${`Ben ${marker}`}, 12, 22, 30) returning id`)
    ;[{ id: carl }] = await as(alice, (sql) => sql<{ id: string }[]>`
      insert into people_people (name, birthday_month, birthday_day) values (${`Carl ${marker}`}, 12, 20) returning id`)
    await as(alice, (sql) => sql`insert into people_gifts (person_id, idea, price_minor, currency) values (${ben}, 'Board game', 120000, 'CZK')`)
    await as(alice, (sql) => sql`insert into people_gifts (person_id, idea, given_on) values (${ben}, 'Old idea', '2025-12-22')`)
  })

  afterAll(async () => {
    await admin`delete from osbot_deliveries where owner_id = ${alice}`
  })

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mine = (items: Record<string, any>[]) => items.filter((x) => x.name.includes(marker))

  it("sends the 3-day card at 10:00, a missed one late, never a passed birthday, each once", async () => {
    const early = await asAlice(() => bot.birthdaysDue(TZ, new Date("2026-12-21T08:30:00Z")))
    // 09:30: Anna's 3-day card isn't due yet; Ben's (Dec 22) was due on the 19th: late.
    expect(mine(early.items).map((x) => [x.name, x.stage, x.late])).toEqual([[`Ben ${marker}`, 3, true]])

    const due = await asAlice(() => bot.birthdaysDue(TZ, threeDaysBefore))
    const cards = mine(due.items)
    expect(cards.map((x) => x.name)).toEqual([`Ben ${marker}`, `Anna ${marker}`])
    const [benCard, annaCard] = cards
    expect(benCard).toMatchObject({ daysLeft: 1, date: "2026-12-22", gifts: [{ idea: "Board game", url: null }], giftsMore: 0 })
    expect(benCard!.gifts[0].price).toMatch(/1,200/)
    expect(annaCard).toMatchObject({ stage: 3, daysLeft: 3, age: 30, late: false, dateLabel: "Thu 24 Dec", key: `${annaCard!.id}:2026-12-24:3` })
    expect(annaCard!.url).toMatch(new RegExp(`/app/people/${annaCard!.id}$`))
    expect(cards.map((x) => x.id)).not.toContain(carl)

    const ack = await asAlice(() => bot.ackBirthdays({ keys: cards.map((x) => x.key) }))
    expect(ack.acked).toBe(2)
    expect((await asAlice(() => bot.ackBirthdays({ keys: [annaCard!.key] }))).acked).toBe(0)
    expect((await asAlice(() => bot.ackBirthdays({ keys: [`${bobPerson}:2026-12-24:3`] }))).acked).toBe(0)
    expect(mine((await asAlice(() => bot.birthdaysDue(TZ, threeDaysBefore))).items)).toEqual([])
  })

  it("sends the card on the day from 10:00, never a day late", async () => {
    const onTheDay = await asAlice(() => bot.birthdaysDue(TZ, new Date("2026-12-24T09:05:00Z")))
    expect(mine(onTheDay.items).map((x) => [x.name, x.stage, x.daysLeft])).toEqual([[`Anna ${marker}`, 0, 0]])
    // Ben's birthday (Dec 22) passed without its card: skipped.
    expect(mine(onTheDay.items).map((x) => x.id)).not.toContain(ben)
  })

  it("nudges on Saturday from 11:00, once a week, with the overdue only", async () => {
    const saturday = new Date("2026-12-19T10:30:00Z") // 11:30 in Prague
    const friday = await asAlice(() => bot.nudgeDue(TZ, new Date("2026-12-18T10:30:00Z")))
    expect(friday.due).toBe(false)
    const due = await asAlice(() => bot.nudgeDue(TZ, saturday))
    expect(due).toMatchObject({ due: true, week: "2026-12-14", time: "11:00" })
    const names = mine(due.people).map((x) => x.name)
    expect(names).toContain(`Anna ${marker}`)
    expect(names).not.toContain(`Carl ${marker}`) // no cadence
    expect(mine(due.people).find((x) => x.name === `Anna ${marker}`)).toMatchObject({ cadence: "every 2 weeks" })

    expect((await asAlice(() => bot.ackNudge({ week: due.week }))).acked).toBe(1)
    expect((await asAlice(() => bot.nudgeDue(TZ, saturday))).due).toBe(false)
  })

  it("/people finds one person, several, or shows what's coming", async () => {
    const one = await asAlice(() => bot.lookup({ q: `anna ${marker}` }))
    expect(one.kind).toBe("person")
    if (one.kind !== "person") return
    expect(one.person).toMatchObject({ name: `Anna ${marker}`, tags: ["friends", "climbing"], cadence: "every 2 weeks" })
    expect(one.person.contacts).toEqual([{ kind: "telegram", label: "Telegram", emoji: expect.any(String), value: "@anna_n", href: "https://t.me/anna_n" }])
    expect(one.person.birthday).toMatchObject({ label: "24 Dec 1996" })

    const several = await asAlice(() => bot.lookup({ q: marker }))
    expect(several.kind).toBe("matches")
    if (several.kind === "matches") expect(several.people.length).toBeGreaterThanOrEqual(4)

    const overview = await asAlice(() => bot.lookup({ q: "" }))
    expect(overview.kind).toBe("overview")
  })

  it("Talked today from a button, and a person that's gone says so", async () => {
    const talked = await asAlice(() => bot.talkedFromBot({ id: ben, note: "" }))
    expect(talked).toMatchObject({ id: ben, name: `Ben ${marker}`, added: true, last: "Talked today" })
    await expect(asAlice(() => bot.talkedFromBot({ id: bobPerson, note: "" }))).rejects.toBeInstanceOf(PeopleInputError)
    await expect(asAlice(() => bot.personCard({ id: bobPerson }))).rejects.toBeInstanceOf(PeopleInputError)
  })
})

describe("osbot people API routes (signed, as the site owner)", () => {
  let owner = ""
  let createdOwner = false
  let soon = ""

  beforeAll(async () => {
    const [row] = await admin`select app.site_owner_id() as id`
    if (row?.id) owner = row.id
    else {
      owner = `test-people-owner-${run}`
      createdOwner = true
      await admin`
        insert into auth."user" (id, name, email, email_verified, role)
        values (${owner}, 'Owner', ${`${owner}@test.local`}, true, 'owner')`
    }
    // Two days ahead: the 3-day card is due (late) whatever the time of day.
    ;[{ id: soon }] = await admin<{ id: string }[]>`
      insert into people_people (owner_id, name, birthday_month, birthday_day)
      values (${owner}, ${`Soon ${marker}`}, extract(month from current_date + 2)::int, extract(day from current_date + 2)::int)
      returning id`
  })

  afterAll(async () => {
    await admin`delete from people_people where id = ${soon}`
    await admin`delete from osbot_deliveries where kind = 'birthday' and key like ${`${soon}:%`}`
    if (createdOwner) await admin`delete from auth."user" where id = ${owner}`
  })

  it("rejects unsigned requests", async () => {
    const response = await routes.peopleBirthdaysDueGET(new Request("http://127.0.0.1:3303/api/internal/osbot/people/birthdays/due"))
    expect(response.status).toBe(401)
  })

  it("serves the due birthday cards and takes the ack once", async () => {
    const due = await call(routes.peopleBirthdaysDueGET, "GET", "/api/internal/osbot/people/birthdays/due")
    expect(due.status).toBe(200)
    expect(due.json.reminderTime).toBe("10:00")
    const card = due.json.items.find((x: { id: string }) => x.id === soon)
    expect(card).toMatchObject({ name: `Soon ${marker}`, stage: 3 })
    const ack = await call(routes.peopleBirthdaysAckPOST, "POST", "/api/internal/osbot/people/birthdays/ack", { keys: [card.key] })
    expect(ack.json.acked).toBe(1)
    const again = await call(routes.peopleBirthdaysDueGET, "GET", "/api/internal/osbot/people/birthdays/due")
    expect(again.json.items.map((x: { id: string }) => x.id)).not.toContain(soon)
    const bad = await call(routes.peopleBirthdaysAckPOST, "POST", "/api/internal/osbot/people/birthdays/ack", { keys: ["nope"] })
    expect(bad.status).toBe(400)
  })

  it("answers /people and says when a person is gone", async () => {
    const found = await call(routes.peopleGET, "GET", `/api/internal/osbot/people?q=${encodeURIComponent(`Soon ${marker}`)}`)
    expect(found.status).toBe(200)
    expect(found.json).toMatchObject({ kind: "person", person: { id: soon } })
    const card = await call(routes.peopleCardGET, "GET", `/api/internal/osbot/people/card?id=${soon}`)
    expect(card.json.person.id).toBe(soon)
    const gone = await call(routes.peopleTalkedPOST, "POST", "/api/internal/osbot/people/talked", { id: bobPerson })
    expect(gone.status).toBe(404)
    expect(gone.json.error).toBe("gone")
  })

  it("takes the nudge ack for a Monday only", async () => {
    const nudge = await call(routes.peopleNudgeDueGET, "GET", "/api/internal/osbot/people/nudge/due")
    expect(nudge.status).toBe(200)
    expect(nudge.json.time).toBe("11:00")
    const bad = await call(routes.peopleNudgeAckPOST, "POST", "/api/internal/osbot/people/nudge/ack", { week: "2026-12-19" })
    expect(bad.status).toBe(400)
  })
})
