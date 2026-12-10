// After a shift: the expense bot's "Tips today?" (budget-bot tips*) and osbot's
// closing checklist (osbot closing*), driven by Work events in the calendar.
// `pnpm test:db`. Runs the services as the owner with a fixed clock.
import { randomBytes } from "node:crypto"
import postgres from "postgres"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: vi.fn(async () => {}),
}))

const { actAs, loadViewer } = await import("@/core/auth")
const tips = await import("@/modules/budget/bot-api/tips")
const closing = await import("@/modules/osbot/closing")

const admin = postgres(process.env.MIGRATION_DATABASE_URL!, { max: 1, onnotice: () => {} })
const run = randomBytes(4).toString("hex")
const owner = `test-shift-${run}`
const TZ = "Europe/Prague"
const SHIFT_DAY = "2030-03-14" // a Thursday, CET (UTC+1)
const OFF_DAY = "2030-03-15"
const at = (iso: string) => new Date(iso)
const asOwner = async <T>(fn: () => Promise<T>) => actAs((await loadViewer(owner))!, fn)

beforeAll(async () => {
  await admin`
    insert into auth."user" (id, name, email, email_verified, timezone)
    values (${owner}, 'Owner', ${`${owner}@test.local`}, true, ${TZ})`
  // 11:00–23:00 Prague on the shift day.
  await admin`
    insert into calendar_events (owner_id, title, location, category, start_at, end_at, timezone)
    values (${owner}, 'Смена — San Carlo', 'San Carlo', 'work', '2030-03-14T10:00:00Z', '2030-03-14T22:00:00Z', ${TZ}),
           (${owner}, 'Dentist', '', 'personal', '2030-03-15T09:00:00Z', '2030-03-15T10:00:00Z', ${TZ})`
  await admin`
    insert into notes_notes (owner_id, title, body)
    values (${owner}, 'Закрытие смены', ${"Перед уходом:\n- [x] Свет\n- [ ] Касса\n- [x] Пол"})`
})

afterAll(async () => {
  await admin`delete from auth."user" where id = ${owner}`
  await admin.end()
})

describe("tips after a shift (expense bot)", () => {
  it("is due from 23:30 on a work day only, once", async () => {
    // 23:29 Prague: not yet. 23:31: due, with the shift. A day off: never.
    expect((await asOwner(() => tips.tipsDue(TZ, at("2030-03-14T22:29:00Z")))).due).toBe(false)
    const due = await asOwner(() => tips.tipsDue(TZ, at("2030-03-14T22:31:00Z")))
    expect(due).toMatchObject({ due: true, date: SHIFT_DAY, label: "Thu 14 Mar", shift: { title: "Смена — San Carlo", from: "11:00", to: "23:00" } })
    // Still due just after midnight (the bot was restarting), for the shift's day.
    expect(await asOwner(() => tips.tipsDue(TZ, at("2030-03-14T23:30:00Z")))).toMatchObject({ due: true, date: SHIFT_DAY })
    expect((await asOwner(() => tips.tipsDue(TZ, at("2030-03-15T22:31:00Z")))).due).toBe(false)
    // Acked: not again.
    await asOwner(() => tips.ackTips({ date: SHIFT_DAY }))
    expect((await asOwner(() => tips.tipsDue(TZ, at("2030-03-14T22:40:00Z")))).due).toBe(false)
  })

  it("saves tips as income in a Tips category on the shift's day, and undoes them", async () => {
    const first = await asOwner(() => tips.saveTips({ date: SHIFT_DAY, amountMinor: 85000 }, TZ))
    expect(first).toMatchObject({ date: SHIFT_DAY, amountMinor: 85000, currency: "CZK", monthMinor: 85000, month: "2030-03" })
    const second = await asOwner(() => tips.saveTips({ date: OFF_DAY, amountMinor: 20000 }, TZ))
    expect(second.monthMinor).toBe(105000)
    const rows = await admin`
      select t.amount_minor::int as amount, t.occurred_on::text as day, t.note, c.name, c.kind
      from budget_transactions t join budget_categories c on c.id = t.category_id
      where t.owner_id = ${owner} order by t.occurred_on`
    expect(rows).toEqual([
      { amount: 85000, day: SHIFT_DAY, note: "Tips · Смена — San Carlo", name: "Tips", kind: "income" },
      { amount: 20000, day: OFF_DAY, note: "Tips", name: "Tips", kind: "income" },
    ])
    expect(await admin`select count(*)::int as n from budget_categories where owner_id = ${owner} and name = 'Tips'`).toEqual([{ n: 1 }])

    await asOwner(() => tips.undoTips({ id: second.id }))
    expect(await admin`select count(*)::int as n from budget_transactions where owner_id = ${owner}`).toEqual([{ n: 1 }])
    await expect(asOwner(() => tips.undoTips({ id: second.id }))).rejects.toMatchObject({ status: 404 })
  })
})

describe("the closing checklist (osbot)", () => {
  it("is due from 22:20 on a work day, fresh; the ack clears the note's ticks once", async () => {
    expect((await asOwner(() => closing.closingDue(TZ, at("2030-03-14T21:19:00Z")))).due).toBe(false)
    const due = await asOwner(() => closing.closingDue(TZ, at("2030-03-14T21:21:00Z")))
    expect(due.due).toBe(true)
    expect(due.card).toMatchObject({ date: SHIFT_DAY, ready: true, done: 0, total: 3 })
    expect(due.card!.items.map((i) => [i.text, i.done])).toEqual([
      ["Свет", false],
      ["Касса", false],
      ["Пол", false],
    ])
    expect((await asOwner(() => closing.closingDue(TZ, at("2030-03-15T21:21:00Z")))).due).toBe(false)

    await asOwner(() => closing.ackClosing({ date: SHIFT_DAY }))
    expect(await admin`select body from notes_notes where owner_id = ${owner}`).toEqual([{ body: "Перед уходом:\n- [ ] Свет\n- [ ] Касса\n- [ ] Пол" }])
    expect((await asOwner(() => closing.closingDue(TZ, at("2030-03-14T21:30:00Z")))).due).toBe(false)
  })

  it("ticks an item in the note itself, and says when the list changed", async () => {
    const after = await asOwner(() => closing.toggleClosing({ line: 2, date: SHIFT_DAY }, TZ))
    expect(after).toMatchObject({ done: 1, total: 3 })
    expect(after.items.find((i) => i.line === 2)).toMatchObject({ text: "Касса", done: true })
    expect(await admin`select body from notes_notes where owner_id = ${owner}`).toEqual([{ body: "Перед уходом:\n- [ ] Свет\n- [x] Касса\n- [ ] Пол" }])
    await expect(asOwner(() => closing.toggleClosing({ line: 0, date: SHIFT_DAY }, TZ))).rejects.toMatchObject({ status: 409 })
  })

  it("starts over: every tick cleared at once", async () => {
    await asOwner(() => closing.toggleClosing({ line: 1, date: SHIFT_DAY }, TZ))
    const fresh = await asOwner(() => closing.resetClosing({ date: SHIFT_DAY }, TZ))
    expect(fresh).toMatchObject({ done: 0, total: 3 })
    expect(await admin`select body from notes_notes where owner_id = ${owner}`).toEqual([{ body: "Перед уходом:\n- [ ] Свет\n- [ ] Касса\n- [ ] Пол" }])
  })

  it("says how to make the list when there's no note", async () => {
    await admin`update notes_notes set title = 'Something else' where owner_id = ${owner}`
    const card = await asOwner(() => closing.closingCard(TZ, at("2030-03-14T21:30:00Z")))
    expect(card).toMatchObject({ ready: false, items: [] })
    expect(card.hint).toMatch(/Закрытие смены/)
  })
})
