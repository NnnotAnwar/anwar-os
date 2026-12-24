import { startOfLocalDay } from "@/modules/calendar/lib/zoned"
import { calendarDate } from "@/lib/time"
import { daysBefore, SHIFTELLA_ZONE } from "./shiftella-days"

// Shiftella's uptime, app errors, scheduled jobs and security self-check: the
// types and the judging, safe for the browser. Reading the answer (zod, cron
// descriptions) is in shiftella-health-parse.ts, on the server only.

export const HEALTH_DAYS = 30

/** The checks run every 5 minutes; nothing newer than this = we don't know. */
export const FRESH_MS = 15 * 60_000
/** A check "from the future" beyond this is a broken clock, not fresh data. */
const SKEW_MS = 5 * 60_000

/** What Shiftella's production watches. One missing from the answer still gets its row, as "No fresh data". */
export const EXPECTED_TARGETS = ["website", "backend"] as const

export type UptimeDay = { day: string; checks: number; failed: number; avgMs: number | null }
export type UptimeTarget = {
  target: string
  up: boolean
  downSince: string | null
  lastAt: string | null
  lastMs: number | null
  lastError: string | null
  days: UptimeDay[]
}
export type Incident = { target: string; startedAt: string; endedAt: string | null; error: string | null }
export type ErrorKind = "render" | "uncaught" | "rejection" | "action" | "other"
export type AppErrorGroup = {
  fingerprint: string
  kind: ErrorKind
  name: string
  message: string
  stack: string
  route: string
  platforms: string[]
  versions: string[]
  systems: string[]
  count: number
  firstAt: string | null
  lastAt: string
}
export type Job = {
  name: string
  schedule: string
  /** "Every 5 minutes"; null when the schedule isn't plain cron. */
  scheduleText: string | null
  active: boolean
  lastAt: string | null
  lastStatus: string | null
  failed24h: number
}
export type SecurityCheck = { id: string; label: string; ok: boolean; findings: string[] }

export type ShiftellaHealth = {
  generatedAt: string | null
  intervalMinutes: number
  targets: UptimeTarget[]
  incidents: Incident[]
  /** null = the answer had no such part, which is not the same as "no errors". */
  errors: { days: { day: string; count: number }[]; groups: AppErrorGroup[]; /** Groups too odd to show. */ unreadable: number } | null
  jobs: Job[] | null
  security: { checkedAt: string | null; checks: SecurityCheck[] } | null
}

/* ---------- uptime ---------- */

export function isFresh(lastAt: string | null | undefined, now: number): boolean {
  if (!lastAt) return false
  const age = now - Date.parse(lastAt)
  return age <= FRESH_MS && age >= -SKEW_MS // NaN fails both
}

export type TargetState = "up" | "down" | "stale"

/**
 * "up" and "down" only on fresh checks. The monitor runs on the same Supabase
 * it watches: when that goes down, the last thing it said was "up".
 */
export function targetState(target: UptimeTarget | undefined, now: number): TargetState {
  if (!target || !isFresh(target.lastAt, now)) return "stale"
  return target.up ? "up" : "down"
}

/** The expected targets first, in a fixed order, then any others Shiftella reports. */
export function targetRows(targets: UptimeTarget[]): { name: string; target: UptimeTarget | undefined }[] {
  const expected = EXPECTED_TARGETS.map((name) => ({ name: name as string, target: targets.find((t) => t.target === name) }))
  const others = targets.filter((t) => !(EXPECTED_TARGETS as readonly string[]).includes(t.target))
  return [...expected, ...others.map((t) => ({ name: t.target, target: t }))]
}

export type DayCell = UptimeDay & {
  /** Checks a fully watched day has by now (today: so far). */
  expected: number
  /** "gap" = too few checks to say anything; a failure shows even on such a day. */
  state: "ok" | "failed" | "gap"
  today: boolean
}

/** Below this share of the expected checks a day is a gap. */
const FULL_SHARE = 0.9
/** Today the newest checks may still be on their way (the interval, the cache). */
const TODAY_SLACK = 3

/** Too few checks to speak for the whole day. */
export const isShort = (c: Pick<DayCell, "checks" | "expected" | "today">) =>
  c.checks === 0 || c.checks < c.expected * FULL_SHARE - (c.today ? TODAY_SLACK : 0)

/** Today's date in Prague, YYYY-MM-DD. */
export function pragueDay(now: number): string {
  const { year, month, day } = calendarDate(new Date(now), SHIFTELLA_ZONE)
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`
}

/** Every day of the period, oldest first; days without checks are gaps, not good days. */
export function dayCells(days: UptimeDay[], now: number, intervalMinutes: number, span = HEALTH_DAYS): DayCell[] {
  const today = pragueDay(now)
  const byDay = new Map(days.map((d) => [d.day, d]))
  const fullDay = Math.round((24 * 60) / intervalMinutes)
  const sinceMidnight = (now - startOfLocalDay(calendarDate(new Date(now), SHIFTELLA_ZONE), SHIFTELLA_ZONE).getTime()) / 60_000

  return Array.from({ length: span }, (_, i) => {
    const day = daysBefore(today, span - 1 - i)
    const d = byDay.get(day) ?? { day, checks: 0, failed: 0, avgMs: null }
    const isToday = day === today
    const expected = isToday ? Math.min(fullDay, Math.floor(sinceMidnight / intervalMinutes)) : fullDay
    const cell = { ...d, expected, today: isToday }
    return { ...cell, state: d.failed > 0 ? "failed" : isShort(cell) ? "gap" : "ok" }
  })
}

export type UptimeSummary = {
  /** Share of checks that passed, 0–1; null until one whole day was watched. */
  share: number | null
  checks: number
  /** Finished days with too few checks. */
  shortDays: number
}

export function uptimeSummary(cells: DayCell[]): UptimeSummary {
  const checks = cells.reduce((n, c) => n + c.checks, 0)
  const failed = cells.reduce((n, c) => n + c.failed, 0)
  const past = cells.filter((c) => !c.today)
  const shortDays = past.filter(isShort).length
  return { share: shortDays < past.length && checks > 0 ? (checks - failed) / checks : null, checks, shortDays }
}

/** "99.98%", rounded down: 100% only when nothing failed. */
export function uptimePercent(share: number): string {
  return `${Math.floor(share * 10_000 + 1e-6) / 100}%`
}

/** "4 min", "3 h 5 min", "2 d 4 h". */
export function formatSpan(ms: number): string {
  const min = Math.max(1, Math.round(ms / 60_000))
  const parts: [number, string][] = [
    [Math.floor(min / 1440), "d"],
    [Math.floor((min % 1440) / 60), "h"],
    [min % 60, "min"],
  ]
  const from = parts.findIndex(([n]) => n > 0)
  return parts
    .slice(from, from + 2)
    .filter(([n]) => n > 0)
    .map(([n, unit]) => `${n} ${unit}`)
    .join(" ")
}

/* ---------- app errors ---------- */

/** What the person using Shiftella saw. */
export const errorKindLabels: Record<ErrorKind, string> = {
  render: "Crash screen",
  action: "“Action failed”",
  uncaught: "Uncaught error",
  rejection: "Uncaught error",
  other: "Error",
}

/** Errors for every day of the period; Shiftella leaves out the days without any. */
export function errorDays(days: { day: string; count: number }[], now: number, span = HEALTH_DAYS): { day: string; views: number }[] {
  const today = pragueDay(now)
  const byDay = new Map(days.map((d) => [d.day, d.count]))
  return Array.from({ length: span }, (_, i) => {
    const day = daysBefore(today, span - 1 - i)
    return { day, views: byDay.get(day) ?? 0 }
  })
}

/* ---------- jobs and security ---------- */

export type JobState = "ok" | "failed" | "flaky" | "paused" | "never"

export function jobState(job: Job): JobState {
  if (!job.active) return "paused"
  if (job.lastStatus === "failed") return "failed"
  if (job.failed24h > 0) return "flaky"
  return job.lastAt ? "ok" : "never"
}

const JOB_ORDER: JobState[] = ["failed", "flaky", "paused", "never", "ok"]

/** The ones to look at first. */
export function sortJobs(jobs: Job[]): Job[] {
  return [...jobs].sort((a, b) => JOB_ORDER.indexOf(jobState(a)) - JOB_ORDER.indexOf(jobState(b)) || a.name.localeCompare(b.name))
}

export const jobsToLookAt = (jobs: Job[]) => jobs.filter((j) => jobState(j) === "failed" || jobState(j) === "flaky").length
export const checksToLookAt = (checks: SecurityCheck[]) => checks.filter((c) => !c.ok).length
