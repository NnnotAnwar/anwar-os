import "server-only"
import { z } from "zod"
import { asViewer } from "@/core/auth"
import { hasModule, runModuleAction } from "@/core/module-actions"
import type { Tx } from "@/db"
import { osbotSettings } from "@/db/schema"
import type { ComparisonRow } from "@/modules/budget/lib/projection"
import { monthOf } from "@/modules/budget/lib/dates"
import { formatMoney } from "@/modules/budget/lib/money"
import type { LimitsData, Overview, PlanRow, UpcomingPayment } from "@/modules/budget/schema"
import type { HabitsDay } from "@/modules/habits/schema"
import type { Upcoming } from "@/modules/people/schema"
import type { BriefTransport } from "@/modules/transport/actions"
import type { TripToday } from "@/modules/trips/schema"
import type { BriefWeather } from "@/modules/weather/lib/forecast"
import { briefPlan } from "./brief-plan"
import { deliveredKeys, recordDeliveries } from "./deliveries"
import { goalsLine } from "./goals"
import { maintenanceLine, type MaintenanceLine } from "./maintenance"
import type { GoalsSummary } from "./lib/goals"
import { clockIn, moneyFacts, type PlanFacts } from "./lib/plan"
import { dailySlot } from "./lib/schedule"
import { today as agenda, type TodayItem, type TodayTask } from "./service"

// The morning brief: one card at the owner's chosen time (default 08:00, on
// by default) with the weather, the day's calendar, tasks, habits, money and payments,
// and an optional AI "Plan for today" written from those (brief-plan.ts).
// Read through the modules' own actions; runs inside actAs(owner) (api.ts),
// or as the signed-in owner for the settings, so RLS scopes every query.

function baseUrl() {
  return (process.env.BETTER_AUTH_URL ?? "").replace(/\/+$/, "")
}

/** Categories shown as "near the limit" (≥ 90 % used). */
const NEAR_LIMIT_PERCENT = 90
const NEAR_SHOWN = 3

/** briefPlan: the AI "Plan for today" (written only when ANTHROPIC_API_KEY is set). */
export type BriefSettings = { briefEnabled: boolean; briefTime: string; briefPlan: boolean }
export const DEFAULT_BRIEF_SETTINGS: BriefSettings = { briefEnabled: true, briefTime: "08:00", briefPlan: true }

const clockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a time like 08:00.")
export const briefSettingsInput = z.object({ briefEnabled: z.boolean(), briefTime: clockTime, briefPlan: z.boolean() })

export async function readBriefSettings(tx: Tx): Promise<BriefSettings> {
  const [row] = await tx
    .select({ briefEnabled: osbotSettings.briefEnabled, briefTime: osbotSettings.briefTime, briefPlan: osbotSettings.briefPlan })
    .from(osbotSettings)
  if (!row) return DEFAULT_BRIEF_SETTINGS
  return { briefEnabled: row.briefEnabled, briefTime: row.briefTime.slice(0, 5), briefPlan: row.briefPlan }
}

export async function saveBriefSettings(input: z.infer<typeof briefSettingsInput>): Promise<BriefSettings> {
  return asViewer(async (tx) => {
    await tx.insert(osbotSettings).values(input).onConflictDoUpdate({ target: osbotSettings.ownerId, set: input })
    return input
  })
}

export type Brief = {
  /** The owner's day (YYYY-MM-DD): the delivery key. */
  date: string
  /** "Wednesday 25 Nov". */
  label: string
  timezone: string
  /** "🌧 8° / 3°, rain from 15:00" in parts; null without the module or when the forecast is unavailable. */
  weather: BriefWeather | null
  /** The next departures from the first saved stop (Transport): "🚋 Malostranská · 22 in 4 min"; null without stops, a key or an answer. */
  transport: BriefTransport
  events: TodayItem[]
  /** Open tasks due today (numbered on the card, like /today). */
  tasks: TodayTask[]
  /** Due today in all, when there are more than listed. */
  tasksToday: number
  overdue: number
  habits: { date: string; habits: HabitsDay["habits"]; done: number; total: number; url: string } | null
  money: {
    currency: string
    month: string
    spentMinor: number
    /** Over the categories that have a monthly limit. */
    limits: { limitMinor: number; spentMinor: number; leftMinor: number } | null
    /** Categories at ≥ 90 % of their limit, fullest first. */
    near: { name: string; percent: number; leftMinor: number }[]
    /** Without limits: the capital-growth plan's monthly saving against this month's net so far. */
    plan: { monthlyContributionMinor: number; monthNetMinor: number } | null
    url: string
  } | null
  /** Recurring expenses charging today. */
  payments: { items: { title: string; amountMinor: number; currency: string; subscription: boolean }[]; url: string } | null
  /** This year's active goals in one line: how many keep up with the year, which are behind. */
  goals: GoalsSummary | null
  /** People whose birthday is today (People), with the age they turn and their open gift ideas; null without the module. */
  birthdays: BriefBirthday[] | null
  /** Maintenance due today or overdue, in one line; null when there is none. */
  maintenance: MaintenanceLine | null
  /** The trip under way today: "Day 3 of 8" and today's plan; null when not travelling or without the module. */
  trip: TripToday
  /** Nothing in the calendar, no tasks, habits or payments: "a clear day". */
  clear: boolean
  /** The AI "Plan for today": 2–4 plain lines, or null (off, no key, over budget, slow or failed). */
  plan: string | null
  /** Already sent by the morning loop (brief/ack). */
  delivered: boolean
  url: string
}

/** The brief for the owner's current day. */
export async function morningBrief(timezone: string, now = new Date()): Promise<Brief> {
  const base = baseUrl()
  const [tasksOn, habitsOn, budgetOn, weatherOn, peopleOn, tripsOn, transportOn] = await Promise.all(
    ["tasks", "habits", "budget", "weather", "people", "trips", "transport"].map((m) => hasModule(m)),
  )
  const day = await agenda(timezone, now)
  const date = day.day
  const [counts, habits, money, payments, weather, delivered, settings, goals, birthdays, maintenance, trip, transport] = await Promise.all([
    tasksOn ? runModuleAction<{ overdue: number; today: number }>("tasks", "counts", {}) : { overdue: 0, today: 0 },
    habitsOn ? habitsOf(base) : null,
    budgetOn ? moneyOf(monthOf(date), base) : null,
    budgetOn ? paymentsOn(date, base) : null,
    // Never holds the brief back: the forecast has its own timeout, and any failure is "no line".
    weatherOn ? runModuleAction<BriefWeather | null>("weather", "brief", {}).catch(() => null) : null,
    deliveredKeys("brief", [date]).then((s) => s.has(date)),
    asViewer(readBriefSettings),
    // A side line: a failure leaves it out instead of holding the brief back.
    goalsLine(timezone, now).catch((error) => {
      console.error("brief: goals line failed", error)
      return null
    }),
    // A side line too: no birthdays line rather than no brief.
    peopleOn
      ? birthdaysOf(base).catch((error) => {
          console.error("brief: birthdays line failed", error)
          return null
        })
      : null,
    maintenanceLine(0).catch((error) => {
      console.error("brief: maintenance line failed", error)
      return null
    }),
    // Another side line: today's plan of a trip under way.
    tripsOn
      ? runModuleAction<TripToday>("trips", "today", {}).catch((error) => {
          console.error("brief: trip line failed", error)
          return null
        })
      : null,
    // Departures have their own 4 s timeout; a failure is "no line".
    transportOn
      ? runModuleAction<BriefTransport>("transport", "brief", {}).catch((error) => {
          console.error("brief: departures line failed", error)
          return null
        })
      : null,
  ])
  const tasks = day.tasks.filter((t) => !t.overdue)
  const brief: Brief = {
    date,
    label: day.date,
    timezone,
    weather,
    transport,
    events: day.events,
    tasks,
    tasksToday: Math.max(counts.today, tasks.length),
    overdue: counts.overdue,
    habits,
    money,
    payments,
    goals,
    birthdays,
    maintenance,
    trip,
    clear: !day.events.length && !tasks.length && !counts.overdue && !habits?.total && !payments?.items.length && !maintenance && !trip,
    plan: null,
    delivered,
    url: `${base}/app`,
  }
  const facts = planFacts(brief, day.tasks.filter((t) => t.overdue), now)
  brief.plan = await briefPlan(facts, { day: date, enabled: settings.briefPlan, timezone })
  return brief
}

/** What the plan is written from: the brief itself, plus the overdue tasks' titles. */
function planFacts(brief: Brief, overdue: TodayTask[], now: Date): PlanFacts {
  return {
    label: brief.label,
    now: clockIn(brief.timezone, now),
    timezone: brief.timezone,
    weather: brief.weather,
    events: [
      ...brief.events.map((e) => ({ time: e.time, title: e.title, location: e.location })),
      // The trip's plan for today reads like the day's events.
      ...(brief.trip?.items ?? []).map((i) => ({
        time: i.time ?? "Any time",
        title: `${i.ending ? "Check out: " : ""}${i.title} (${brief.trip!.name})`,
        location: i.address,
      })),
    ],
    tasks: brief.tasks.map((t) => ({ title: t.title, time: t.time })),
    tasksToday: brief.tasksToday,
    overdue: overdue.map((t) => ({ title: t.title })),
    overdueCount: brief.overdue,
    habits: (brief.habits?.habits ?? []).map((h) => ({ name: h.name, done: h.done })),
    money: brief.money ? moneyFacts(brief.money) : [],
    payments: (brief.payments?.items ?? []).map((p) => `${p.title} ${formatMoney(p.amountMinor, p.currency)}`),
  }
}

export type BriefBirthday = { id: string; name: string; age: number | null; gifts: number; url: string }

/** Birthdays today (People), for "🎂 Birthday today: Anna (30)". */
async function birthdaysOf(base: string): Promise<BriefBirthday[]> {
  const { birthdays } = await runModuleAction<Upcoming>("people", "upcoming", { days: 0 })
  return birthdays.map((p) => ({ id: p.id, name: p.name, age: p.nextBirthday.age, gifts: p.openGifts, url: `${base}/app/people/${p.id}` }))
}

async function habitsOf(base: string): Promise<Brief["habits"]> {
  const day = await runModuleAction<HabitsDay>("habits", "today", {})
  if (!day.habits.length) return null
  return {
    date: day.date,
    habits: day.habits,
    done: day.habits.filter((h) => h.done).length,
    total: day.habits.length,
    url: `${base}/app/habits`,
  }
}

async function moneyOf(month: string, base: string): Promise<Brief["money"]> {
  const [overview, limits, plan] = await Promise.all([
    runModuleAction<Overview>("budget", "overview", { month }),
    runModuleAction<LimitsData>("budget", "limits", { month }),
    runModuleAction<{ plan: PlanRow | null; rows: ComparisonRow[] }>("budget", "getPlan", {}),
  ])
  const capped = limits.items
  const sum = (pick: (i: (typeof capped)[number]) => number) => capped.reduce((s, i) => s + pick(i), 0)
  return {
    currency: overview.baseCurrency,
    month,
    spentMinor: overview.expenseMinor,
    limits: capped.length ? { limitMinor: sum((i) => i.limitMinor), spentMinor: sum((i) => i.spentMinor), leftMinor: sum((i) => i.leftMinor) } : null,
    near: capped
      .filter((i) => i.percent >= NEAR_LIMIT_PERCENT)
      .sort((a, b) => b.percent - a.percent)
      .slice(0, NEAR_SHOWN)
      .map((i) => ({ name: i.name, percent: i.percent, leftMinor: i.leftMinor })),
    plan:
      !capped.length && plan.plan && plan.plan.currency === overview.baseCurrency && plan.plan.monthlyContributionMinor > 0
        ? { monthlyContributionMinor: plan.plan.monthlyContributionMinor, monthNetMinor: overview.netMinor }
        : null,
    url: `${base}/app/budget${capped.length ? "/limits" : ""}`,
  }
}

async function paymentsOn(date: string, base: string): Promise<Brief["payments"]> {
  const payments = await runModuleAction<UpcomingPayment[]>("budget", "upcomingPayments", { from: date, to: date })
  return {
    items: payments.map((p) => ({ title: p.note, amountMinor: p.amountMinor, currency: p.currency, subscription: p.subscription })),
    url: `${base}/app/budget/subscriptions`,
  }
}

export type BriefDue = { due: boolean; date: string; time: string; brief: Brief | null }

/**
 * Whether the morning brief should go out now: switched on, inside its window
 * (dailySlot: from its time until CUTOFF_MINUTES later, so no stale "good
 * morning" at lunch after an outage) and not sent yet that day. Nothing is
 * marked sent until brief/ack.
 */
export async function briefDue(timezone: string, now = new Date()): Promise<BriefDue> {
  const settings = await asViewer(readBriefSettings)
  const slot = dailySlot(now, timezone, settings.briefTime)
  const none = { due: false, date: slot.date, time: settings.briefTime, brief: null }
  if (!settings.briefEnabled || slot.state !== "due") return none
  if ((await deliveredKeys("brief", [slot.date])).has(slot.date)) return none
  return { due: true, date: slot.date, time: settings.briefTime, brief: await morningBrief(timezone, now) }
}

export const ackBriefInput = z.object({ date: z.iso.date("Use a date like 2026-11-25.") })

/** Records the brief for `date` as sent (idempotent). */
export async function ackBrief({ date }: z.infer<typeof ackBriefInput>) {
  return { acked: await recordDeliveries("brief", [date]) }
}
