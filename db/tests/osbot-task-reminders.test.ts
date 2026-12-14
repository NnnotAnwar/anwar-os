// osbot's task reminders (tasks/reminders/*): tasks with a time, read in the
// owner's zone, sent once (osbot_deliveries "task"). `pnpm test:db`. Runs the
// service as the owner with a fixed clock.
import { randomBytes } from "node:crypto"
import postgres from "postgres"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: vi.fn(async () => {}),
}))

const { actAs, loadViewer } = await import("@/core/auth")
const reminders = await import("@/modules/osbot/task-reminders")

const admin = postgres(process.env.MIGRATION_DATABASE_URL!, { max: 1, onnotice: () => {} })
const run = randomBytes(4).toString("hex")
const owner = `test-task-reminders-${run}`
const TZ = "Europe/Prague"
const DAY = "2030-03-14" // CET (UTC+1): 20:00 Prague = 19:00 UTC
const at = (iso: string) => new Date(iso)
const asOwner = async <T>(fn: () => Promise<T>) => actAs((await loadViewer(owner))!, fn)
const ids: Record<string, string> = {}

beforeAll(async () => {
  await admin`
    insert into auth."user" (id, name, email, email_verified, timezone)
    values (${owner}, 'Owner', ${`${owner}@test.local`}, true, ${TZ})`
  const rows = await admin`
    insert into tasks_tasks (owner_id, title, due_date, due_time, done_at)
    values (${owner}, 'Order the menus', ${DAY}, '20:00', null),
           (${owner}, 'Call the bank', ${DAY}, '20:30', null),
           (${owner}, 'Already done', ${DAY}, '20:00', now()),
           (${owner}, 'No time', ${DAY}, null, null)
    returning id, title`
  for (const r of rows) ids[r.title] = r.id
})

afterAll(async () => {
  await admin`delete from auth."user" where id = ${owner}`
  await admin.end()
})

describe("task reminders (osbot)", () => {
  it("returns open tasks whose time has come, with a link", async () => {
    expect((await asOwner(() => reminders.taskRemindersDue(TZ, at("2030-03-14T18:59:00Z")))).items).toEqual([])
    const { items } = await asOwner(() => reminders.taskRemindersDue(TZ, at("2030-03-14T19:00:02Z")))
    expect(items).toEqual([
      expect.objectContaining({
        key: `${ids["Order the menus"]}:${DAY}T20:00`,
        title: "Order the menus",
        when: "20:00",
        late: false,
        url: expect.stringMatching(new RegExp(`/app/tasks\\?task=${ids["Order the menus"]}$`)),
      }),
    ])
  })

  it("sends each once: acked keys are not returned again", async () => {
    const { items } = await asOwner(() => reminders.taskRemindersDue(TZ, at("2030-03-14T19:31:00Z")))
    expect(items.map((i) => i.title)).toEqual(["Order the menus", "Call the bank"])
    expect(await asOwner(() => reminders.ackTaskReminders({ keys: [items[0].key] }))).toEqual({ acked: 1 })
    expect(await asOwner(() => reminders.ackTaskReminders({ keys: [items[0].key] }))).toEqual({ acked: 0 })
    const after = await asOwner(() => reminders.taskRemindersDue(TZ, at("2030-03-14T19:32:00Z")))
    expect(after.items.map((i) => i.title)).toEqual(["Call the bank"])
  })

  it("arms again when the task moves to another time", async () => {
    await admin`update tasks_tasks set due_time = '21:00', updated_at = '2030-03-14T19:40:00Z' where id = ${ids["Order the menus"]}`
    const { items } = await asOwner(() => reminders.taskRemindersDue(TZ, at("2030-03-14T20:00:30Z")))
    expect(items.map((i) => i.key)).toContain(`${ids["Order the menus"]}:${DAY}T21:00`)
  })

  it("records the delivery as the owner", async () => {
    const rows = await admin`select owner_id from osbot_deliveries where kind = 'task' and key like ${`${ids["Order the menus"]}%`}`
    expect(rows).toEqual([{ owner_id: owner }])
  })
})
