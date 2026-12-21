import { beforeEach, describe, expect, it, vi } from "vitest"

// The brief reads everything through module actions and the delivery log;
// those are faked here, so this checks what the card is made of and when it
// is due. db/tests/osbot-brief.test.ts runs the same against Postgres.

const state = vi.hoisted(() => ({
  modules: new Set(["tasks", "habits", "budget"]),
  settings: { briefEnabled: true, briefTime: "08:00", briefPlan: true },
  delivered: new Set<string>(),
  actions: {} as Record<string, unknown>,
  plan: null as string | null,
}))

// The plan's cache and Claude call are tested in lib/plan.test.ts and db/tests/osbot-brief-plan.test.ts.
const briefPlan = vi.hoisted(() => vi.fn<(facts: unknown, options: unknown) => Promise<string | null>>(async () => state.plan))
vi.mock("./brief-plan", () => ({ briefPlan }))

vi.mock("server-only", () => ({}))
vi.mock("@/core/auth", () => ({ asViewer: vi.fn(async () => state.settings) }))
vi.mock("@/core/module-actions", () => ({
  hasModule: vi.fn(async (id: string) => state.modules.has(id)),
  runModuleAction: vi.fn(async (module: string, name: string, input: unknown) => {
    const value = state.actions[`${module}.${name}`]
    return typeof value === "function" ? value(input) : value
  }),
}))
vi.mock("./deliveries", () => ({
  deliveredKeys: vi.fn(async (_kind: string, keys: string[]) => new Set(keys.filter((k) => state.delivered.has(k)))),
  recordDeliveries: vi.fn(async (_kind: string, keys: string[]) => keys.filter((k) => !state.delivered.has(k)).length),
}))
vi.mock("./service", () => ({
  today: vi.fn(async () => ({
    date: "Wednesday 25 Nov",
    day: "2026-11-25",
    timezone: "Europe/Prague",
    events: [{ title: "Dentist", location: "Vinohradská 1", allDay: false, start: "", end: "", time: "14:00 – 15:00" }],
    tasks: [
      { id: "t-old", title: "Pay rent", overdue: true, dueDate: "2026-11-20", time: null, url: "u1" },
      { id: "t-now", title: "Call the bank", overdue: false, dueDate: "2026-11-25", time: "10:00", url: "u2" },
    ],
    tasksTotal: 2,
    newFeedback: 0,
    url: "x",
  })),
}))

const { ackBrief, briefDue, morningBrief } = await import("./brief")

const limit = (name: string, limitMinor: number, spentMinor: number) => ({
  categoryId: name,
  name,
  color: "",
  limitMinor,
  spentMinor,
  leftMinor: limitMinor - spentMinor,
  percent: Math.floor((spentMinor / limitMinor) * 100),
  status: "ok",
  paceMinor: null,
  averageMinor: 0,
})

beforeEach(() => {
  process.env.BETTER_AUTH_URL = "https://os.example"
  state.modules = new Set(["tasks", "habits", "budget"])
  state.settings = { briefEnabled: true, briefTime: "08:00", briefPlan: true }
  state.plan = null
  briefPlan.mockClear()
  state.delivered = new Set()
  state.actions = {
    "tasks.counts": { overdue: 1, today: 1 },
    "habits.today": {
      date: "2026-11-25",
      habits: [
        { id: "h1", name: "Stretch", emoji: "🧘", done: true, current: 3 },
        { id: "h2", name: "Read", emoji: "", done: false, current: 0 },
      ],
    },
    "budget.overview": { baseCurrency: "CZK", expenseMinor: 1_240_000, netMinor: 300_000 },
    "budget.limits": {
      month: "2026-11",
      items: [limit("Food", 500_000, 460_000), limit("Fun", 200_000, 50_000), limit("Taxi", 100_000, 120_000)],
    },
    "budget.getPlan": { plan: null, rows: [] },
    "budget.upcomingPayments": [
      { recurringId: "r1", note: "Netflix", amountMinor: 29_900, currency: "CZK", date: "2026-11-25", subscription: true, categoryName: null, accountName: "" },
    ],
  }
})

describe("morningBrief", () => {
  it("collects the day: calendar, today's tasks and the overdue count, habits, money and payments", async () => {
    const brief = await morningBrief("Europe/Prague", new Date("2026-11-25T07:00:00Z"))
    expect(brief).toMatchObject({
      date: "2026-11-25",
      label: "Wednesday 25 Nov",
      events: [{ title: "Dentist", time: "14:00 – 15:00", location: "Vinohradská 1" }],
      tasksToday: 1,
      overdue: 1,
      clear: false,
      delivered: false,
      url: "https://os.example/app",
    })
    // Only today's tasks are listed (numbered by the bot); the overdue one is a count.
    expect(brief.tasks.map((t) => t.id)).toEqual(["t-now"])
    expect(brief.habits).toEqual({
      date: "2026-11-25",
      habits: (state.actions["habits.today"] as { habits: unknown[] }).habits,
      done: 1,
      total: 2,
      url: "https://os.example/app/habits",
    })
    expect(brief.money).toEqual({
      currency: "CZK",
      month: "2026-11",
      spentMinor: 1_240_000,
      limits: { limitMinor: 800_000, spentMinor: 630_000, leftMinor: 170_000 },
      // ≥ 90 %, fullest first; Fun at 25 % is left out.
      near: [
        { name: "Taxi", percent: 120, leftMinor: -20_000 },
        { name: "Food", percent: 92, leftMinor: 40_000 },
      ],
      plan: null,
      url: "https://os.example/app/budget/limits",
    })
    expect(brief.payments).toEqual({
      items: [{ title: "Netflix", amountMinor: 29_900, currency: "CZK", subscription: true }],
      url: "https://os.example/app/budget/subscriptions",
    })
  })

  it("asks for the plan with the brief's own facts and carries the answer", async () => {
    state.plan = "Bank call at 10:00 first.\nLeave for the dentist by 13:40."
    const brief = await morningBrief("Europe/Prague", new Date("2026-11-25T07:00:00Z"))
    expect(brief.plan).toBe(state.plan)
    expect(briefPlan).toHaveBeenCalledTimes(1)
    const [facts, options] = briefPlan.mock.calls[0]!
    expect(options).toEqual({ day: "2026-11-25", enabled: true, timezone: "Europe/Prague" })
    expect(facts).toMatchObject({
      label: "Wednesday 25 Nov",
      now: "08:00",
      events: [{ time: "14:00 – 15:00", title: "Dentist", location: "Vinohradská 1" }],
      tasks: [{ title: "Call the bank", time: "10:00" }],
      overdue: [{ title: "Pay rent" }],
      overdueCount: 1,
      habits: [
        { name: "Stretch", done: true },
        { name: "Read", done: false },
      ],
      payments: [expect.stringMatching(/^Netflix CZK\s299$/)],
    })
    expect((facts as { money: string[] }).money[1]).toMatch(/^CZK\s1,700 left of the monthly limits$/)

    state.settings = { briefEnabled: true, briefTime: "08:00", briefPlan: false }
    state.plan = null
    const off = await morningBrief("Europe/Prague", new Date("2026-11-25T07:00:00Z"))
    expect(briefPlan.mock.calls[1]![1]).toMatchObject({ enabled: false })
    expect(off.plan).toBeNull()
  })

  it("carries the weather line, and drops it when the forecast fails or the module is off", async () => {
    expect((await morningBrief("Europe/Prague")).weather).toBeNull()
    state.modules.add("weather")
    const line = { place: "Prague", emoji: "🌧", high: 8, low: 3, spell: "rain from 15:00" }
    state.actions["weather.brief"] = line
    expect((await morningBrief("Europe/Prague")).weather).toEqual(line)
    state.actions["weather.brief"] = () => Promise.reject(new Error("Open-Meteo answered 503"))
    const brief = await morningBrief("Europe/Prague")
    expect(brief.weather).toBeNull()
    expect(brief.events).toHaveLength(1)
  })

  it("adds the trip under way and its plan for today; a failing trips module only drops the line", async () => {
    expect((await morningBrief("Europe/Prague")).trip).toBeNull()
    state.modules.add("trips")
    const trip = {
      id: "trip-1",
      name: "Lisbon",
      dayLabel: "Day 3 of 8",
      today: "2026-11-25",
      items: [{ title: "Tram 28", kind: "activity", time: "14:00", ending: false, address: "Rua A" }],
      url: "https://os.example/app/trips/trip-1",
    }
    state.actions["trips.today"] = trip
    const brief = await morningBrief("Europe/Prague", new Date("2026-11-25T07:00:00Z"))
    expect(brief.trip).toEqual(trip)
    // The plan is written knowing the trip's day too.
    const [facts] = briefPlan.mock.calls.at(-1)! as unknown as [{ events: { title: string; time: string; location: string }[] }]
    expect(facts.events).toContainEqual({ time: "14:00", title: "Tram 28 (Lisbon)", location: "Rua A" })
    state.actions["trips.today"] = () => Promise.reject(new Error("boom"))
    const failed = await morningBrief("Europe/Prague")
    expect(failed.trip).toBeNull()
    expect(failed.events).toHaveLength(1)
  })

  it("falls back to the savings plan without limits", async () => {
    state.actions["budget.limits"] = { month: "2026-11", items: [] }
    state.actions["budget.getPlan"] = { plan: { currency: "CZK", monthlyContributionMinor: 1_000_000 }, rows: [] }
    const brief = await morningBrief("Europe/Prague")
    expect(brief.money).toMatchObject({ limits: null, near: [], plan: { monthlyContributionMinor: 1_000_000, monthNetMinor: 300_000 } })
    expect(brief.money!.url).toBe("https://os.example/app/budget")
  })

  it("leaves out modules that are off, and calls an empty day clear", async () => {
    const { today } = await import("./service")
    vi.mocked(today).mockResolvedValueOnce({
      date: "Wednesday 25 Nov",
      day: "2026-11-25",
      timezone: "Europe/Prague",
      events: [],
      tasks: [],
      tasksTotal: 0,
      newFeedback: 0,
      url: "x",
    })
    state.modules = new Set(["tasks"])
    state.actions["tasks.counts"] = { overdue: 0, today: 0 }
    const brief = await morningBrief("Europe/Prague")
    expect(brief).toMatchObject({ habits: null, money: null, payments: null, goals: null, tasks: [], overdue: 0, clear: true })
  })

  it("names today's birthdays, and leaves the line out without People or when it fails", async () => {
    expect((await morningBrief("Europe/Prague")).birthdays).toBeNull()
    state.modules.add("people")
    const anna = { id: "p1", name: "Anna", nextBirthday: { date: "2026-11-25", daysLeft: 0, age: 30 }, openGifts: 2 }
    state.actions["people.upcoming"] = (input: { days: number }) => {
      expect(input).toEqual({ days: 0 })
      return { today: "2026-11-25", birthdays: [anna], overdue: [] }
    }
    expect((await morningBrief("Europe/Prague")).birthdays).toEqual([
      { id: "p1", name: "Anna", age: 30, gifts: 2, url: "https://os.example/app/people/p1" },
    ])
    state.actions["people.upcoming"] = () => Promise.reject(new Error("db down"))
    const brief = await morningBrief("Europe/Prague")
    expect(brief.birthdays).toBeNull()
    expect(brief.events).toHaveLength(1)
  })

  it("sums up this year's goals in one line", async () => {
    state.modules = new Set(["tasks", "goals"])
    const progress = (current: number, target: number) => ({ kind: "target", current, target, unit: "books", ratio: current / target })
    state.actions["goals.list"] = [
      { id: "g1", title: "Read 20 books", status: "active", targetValue: 20, targetUnit: "books", currentValue: 4, progress: progress(4, 20) },
      { id: "g2", title: "Read 10 papers", status: "active", targetValue: 10, targetUnit: "papers", currentValue: 9, progress: progress(9, 10) },
    ]
    const brief = await morningBrief("Europe/Prague", new Date("2026-11-25T07:00:00Z"))
    expect(brief.goals).toEqual({
      active: 2,
      onTrack: 1,
      behind: [{ title: "Read 20 books", percent: 20 }],
      behindCount: 1,
      url: "https://os.example/app/goals",
    })
  })

  it("leaves the goals line out when it fails", async () => {
    state.modules = new Set(["tasks", "goals"])
    state.actions["goals.list"] = () => Promise.reject(new Error("db down"))
    vi.spyOn(console, "error").mockImplementationOnce(() => {})
    expect((await morningBrief("Europe/Prague")).goals).toBeNull()
  })

  it("adds a maintenance line when something is due today or overdue", async () => {
    state.modules = new Set(["tasks", "maintenance"])
    const item = (title: string, category: string, effectiveOn: string, tone: string) => ({ title, category, status: { effectiveOn, tone } })
    state.actions["maintenance.upcoming"] = (input: { days: number; includeOverdue: boolean }) => {
      expect(input).toEqual({ days: 0, includeOverdue: true })
      return { today: "2026-11-25", items: [item("STK", "car", "2026-11-20", "overdue"), item("Boiler service", "home", "2026-11-25", "today")] }
    }
    const brief = await morningBrief("Europe/Prague")
    expect(brief.maintenance).toEqual({
      overdue: 1,
      due: 1,
      items: [
        { title: "STK", emoji: "🚗", dueOn: "2026-11-20", dateLabel: "20 Nov", overdue: true },
        { title: "Boiler service", emoji: "🏠", dueOn: "2026-11-25", dateLabel: "25 Nov", overdue: false },
      ],
      url: "https://os.example/app/maintenance",
    })

    state.actions["maintenance.upcoming"] = { today: "2026-11-25", items: [] }
    expect((await morningBrief("Europe/Prague")).maintenance).toBeNull()
    state.modules = new Set(["tasks"])
    expect((await morningBrief("Europe/Prague")).maintenance).toBeNull()
  })

  it("is not clear while something is overdue", async () => {
    const { today } = await import("./service")
    vi.mocked(today).mockResolvedValueOnce({ date: "", day: "2026-11-25", timezone: "", events: [], tasks: [], tasksTotal: 1, newFeedback: 0, url: "" })
    state.modules = new Set(["tasks"])
    expect((await morningBrief("Europe/Prague")).clear).toBe(false)
  })
})

describe("briefDue", () => {
  const TZ = "Europe/Prague"

  it("is due from the brief's time until three hours later, once a day", async () => {
    expect(await briefDue(TZ, new Date("2026-11-25T06:59:00Z"))).toEqual({ due: false, date: "2026-11-25", time: "08:00", brief: null })
    const due = await briefDue(TZ, new Date("2026-11-25T07:00:00Z"))
    expect(due).toMatchObject({ due: true, date: "2026-11-25", time: "08:00" })
    expect(due.brief?.date).toBe("2026-11-25")
    // Sent and acked: not again that day.
    expect(await ackBrief({ date: "2026-11-25" })).toEqual({ acked: 1 })
    state.delivered.add("2026-11-25")
    expect((await briefDue(TZ, new Date("2026-11-25T07:01:00Z"))).due).toBe(false)
  })

  it("skips a brief more than three hours late (the bot was down)", async () => {
    expect((await briefDue(TZ, new Date("2026-11-25T09:59:00Z"))).due).toBe(true)
    expect(await briefDue(TZ, new Date("2026-11-25T10:00:00Z"))).toMatchObject({ due: false, brief: null })
  })

  it("follows the owner's time and switch", async () => {
    state.settings = { briefEnabled: true, briefTime: "06:30", briefPlan: true }
    expect((await briefDue(TZ, new Date("2026-11-25T05:30:00Z"))).due).toBe(true)
    state.settings = { briefEnabled: false, briefTime: "06:30", briefPlan: true }
    expect((await briefDue(TZ, new Date("2026-11-25T05:30:00Z"))).due).toBe(false)
  })
})
