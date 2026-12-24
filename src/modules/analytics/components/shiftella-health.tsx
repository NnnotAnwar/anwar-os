"use client"

import { useEffect, useRef, useState, type ReactNode } from "react"
import { Bug, ChartBar, ChevronDown, CircleCheckIcon, Clock, OctagonXIcon, TriangleAlertIcon, type AppIcon } from "@/components/icons"
import { EmptyState } from "@/components/list/shortcut-hint"
import { Button } from "@/components/ui/button"
import { formatRelative } from "@/lib/time"
import { cn } from "@/lib/utils"
import {
  checksToLookAt,
  dayCells,
  errorDays,
  errorKindLabels,
  formatSpan,
  HEALTH_DAYS,
  jobState,
  jobsToLookAt,
  sortJobs,
  targetRows,
  targetState,
  uptimePercent,
  uptimeSummary,
  type AppErrorGroup,
  type Incident,
  type Job,
  type JobState,
  type SecurityCheck,
  type ShiftellaHealth,
  type TargetState,
  type UptimeTarget,
} from "../lib/shiftella-health"
import { pollShiftellaHealth } from "../server-actions"
import type { HealthAnswer } from "../shiftella-source"
import { DailyBars } from "./daily-bars"
import { dayMark, UptimeStrip } from "./uptime-strip"

const POLL_MS = 60_000
/** Between answers the ages move on, and an old check stops counting as "up". */
const TICK_MS = 20_000
const GROUPS_SHOWN = 8
const INCIDENTS_SHOWN = 3

const num = (n: number) => n.toLocaleString("en")
const targetNames: Record<string, string> = { website: "Website", backend: "Backend" }
const targetName = (target: string) => targetNames[target] ?? target

type ViewClock = { now: number; ago: (iso: string) => string; when: (iso: string) => string }

/**
 * Shiftella's uptime, app errors, jobs and security, asked again every minute
 * while on screen. "Up" is judged against the clock as it is now, so a page left
 * open, or shown from the phone's cache, turns to "No fresh data" on its own.
 */
export function ShiftellaHealthView({ initial, timezone }: { initial: HealthAnswer; timezone: string }) {
  const [answer, setAnswer] = useState(initial)
  /** The last answer with data: kept on screen, marked as old, when Shiftella stops answering. */
  const [health, setHealth] = useState(initial.status === "ok" ? initial.health : null)
  // The server's clock for the first render (so it hydrates as rendered), the device's after.
  const [now, setNow] = useState(() => Date.parse(initial.now))

  // The page is kept alive between visits: a new render from the server replaces what the last visit showed.
  const [snapshot, setSnapshot] = useState(initial)
  if (snapshot !== initial) {
    setSnapshot(initial)
    setAnswer(initial)
    if (initial.status === "ok") setHealth(initial.health)
    setNow(Date.parse(initial.now))
  }

  const askedAt = useRef(Date.parse(initial.now))
  const poll = initial.status !== "not_configured"
  useEffect(() => {
    let cancelled = false
    const tick = () => setNow(Date.now())
    async function refresh() {
      if (document.visibilityState !== "visible") return
      askedAt.current = Date.now()
      // Our own server out of reach (offline, a deploy): keep what's shown, it ages by the clock.
      const next = await pollShiftellaHealth().catch(() => null)
      if (cancelled || !next) return
      setAnswer(next)
      if (next.status === "ok") setHealth(next.health)
      tick()
    }
    const onVisibility = () => {
      if (document.visibilityState !== "visible") return
      tick()
      if (Date.now() - askedAt.current >= POLL_MS) void refresh()
    }
    tick()
    if (!poll) return
    if (Date.now() - askedAt.current >= POLL_MS) void refresh()
    const ticker = setInterval(tick, TICK_MS)
    const poller = setInterval(() => void refresh(), POLL_MS)
    document.addEventListener("visibilitychange", onVisibility)
    return () => {
      cancelled = true
      clearInterval(ticker)
      clearInterval(poller)
      document.removeEventListener("visibilitychange", onVisibility)
    }
  }, [poll])

  if (answer.status === "not_configured") {
    return (
      <EmptyState icon={ChartBar} title="Shiftella isn't connected">
        Set SHIFTELLA_USAGE_URL and SHIFTELLA_USAGE_TOKEN on the server. The token is the same one Shiftella&apos;s
        usage-export function checks.
      </EmptyState>
    )
  }
  if (answer.status === "not_available") {
    return (
      <EmptyState icon={Clock} title="Not available yet">
        Uptime, app errors and the security check come with Shiftella&apos;s next production release. They appear here by
        themselves.
      </EmptyState>
    )
  }
  if (!health) {
    return (
      <EmptyState icon={TriangleAlertIcon} title="No fresh data">
        Shiftella didn&apos;t answer: its Supabase is down or slow, or it refused the token. Nobody knows from here
        whether the app is up. This page asks again every minute.
      </EmptyState>
    )
  }

  const format = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
  const clock: ViewClock = {
    now,
    ago: (iso) => formatRelative(new Date(Math.min(Date.parse(iso), now)), new Date(now), "en"),
    when: (iso) => format.format(new Date(iso)),
  }
  return <Overview health={health} clock={clock} answered={answer.status === "ok"} />
}

function Overview({ health, clock, answered }: { health: ShiftellaHealth; clock: ViewClock; answered: boolean }) {
  const rows = targetRows(health.targets).map((r) => ({ ...r, state: answered ? targetState(r.target, clock.now) : ("stale" as const) }))
  const failingChecks = checksToLookAt(health.security?.checks ?? [])
  const failingJobs = jobsToLookAt(health.jobs ?? [])

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {rows.some((r) => r.state === "stale") && (
        <p role="status" className="arrive text-meta rounded-xl bg-warning-surface px-4 py-3 text-warning-text">
          {answered ? "The last checks are too old to go by." : "Shiftella didn't answer just now; what's below is from before."}{" "}
          The monitor runs on Shiftella&apos;s Supabase and can&apos;t report Supabase itself being down.
        </p>
      )}
      {(failingChecks > 0 || failingJobs > 0) && (
        <nav aria-label="Needs a look" className="flex flex-wrap gap-2">
          {failingChecks > 0 && <JumpLink href="#security">{failingChecks === 1 ? "1 security check" : `${failingChecks} security checks`}</JumpLink>}
          {failingJobs > 0 && <JumpLink href="#jobs">{failingJobs === 1 ? "1 job failed" : `${failingJobs} jobs failed`}</JumpLink>}
        </nav>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 md:grid-cols-[repeat(2,minmax(0,1fr))]">
        {rows.map((r) => (
          <TargetCard key={r.name} name={targetName(r.name)} target={r.target} state={r.state} interval={health.intervalMinutes} clock={clock} />
        ))}
      </div>
      <Legend />

      <Incidents incidents={health.incidents} clock={clock} />
      <Errors errors={health.errors} clock={clock} />

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 md:grid-cols-[repeat(2,minmax(0,1fr))]">
        <Security security={health.security} clock={clock} />
        <Jobs jobs={health.jobs} clock={clock} />
      </div>
      <p className="text-caption text-muted-foreground">
        The last {HEALTH_DAYS} days, in Prague days. Checked every {health.intervalMinutes} minutes by Shiftella, asked for
        here every minute. Outages also come to Telegram from Shiftella.
      </p>
    </div>
  )
}

function JumpLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      className="text-meta inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-error-surface px-3 text-destructive outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-9"
    >
      <TriangleAlertIcon className="size-4 shrink-0" />
      {children}
    </a>
  )
}

function Card({ id, title, hint, children }: { id?: string; title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className="glass grid scroll-mt-24 grid-cols-[minmax(0,1fr)] gap-3 rounded-xl p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="text-card-title">{title}</h2>
        {hint && <p className="text-caption text-muted-foreground tabular-nums">{hint}</p>}
      </div>
      {children}
    </section>
  )
}

/** Text somebody else wrote: always plain, wrapped anywhere. */
const FOREIGN = "min-w-0 [overflow-wrap:anywhere]"

/* ---------- uptime ---------- */

const states: Record<TargetState, { label: string; icon: AppIcon; tone: string }> = {
  up: { label: "Up", icon: CircleCheckIcon, tone: "text-emerald-700 dark:text-emerald-300" },
  down: { label: "Down", icon: OctagonXIcon, tone: "text-destructive" },
  stale: { label: "No fresh data", icon: Clock, tone: "text-warning-text" },
}

function TargetCard({ name, target, state, interval, clock }: { name: string; target?: UptimeTarget; state: TargetState; interval: number; clock: ViewClock }) {
  const { label, icon: Icon, tone } = states[state]
  const cells = dayCells(target?.days ?? [], clock.now, interval)
  const uptime = uptimeSummary(cells)
  return (
    <section className="glass grid grid-cols-[minmax(0,1fr)] gap-3 rounded-xl p-4" data-testid="uptime-target">
      <div className="grid gap-1">
        <div className="flex items-center justify-between gap-3">
          <h2 className={cn("text-card-title", FOREIGN)}>{name}</h2>
          <p className={cn("text-body-strong flex shrink-0 items-center gap-1.5", tone)}>
            <Icon className="size-4" />
            {label}
          </p>
        </div>
        <p className="text-meta text-muted-foreground tabular-nums">
          {target?.lastAt ? <>Last check {clock.ago(target.lastAt)}</> : "No checks received"}
          {state === "up" && target?.lastMs != null && ` · ${num(target.lastMs)} ms`}
          {state === "stale" && target?.lastAt && !target.up && " · it was down then"}
        </p>
        {state === "down" && (
          <p className={cn("text-meta text-destructive", FOREIGN)}>
            {target?.downSince && `For ${formatSpan(clock.now - Date.parse(target.downSince))}, since ${clock.when(target.downSince)}. `}
            {target?.lastError}
          </p>
        )}
      </div>
      <UptimeStrip cells={cells} label={`${name} checks`} />
      <p className="text-meta flex flex-wrap items-baseline gap-x-2 tabular-nums">
        <span className="text-body-strong">{uptime.share === null ? "Not enough checks yet" : uptimePercent(uptime.share)}</span>
        <span className="text-caption text-muted-foreground">
          {uptime.share !== null && `of ${num(uptime.checks)} checks passed`}
          {uptime.share !== null && uptime.shortDays > 0 && " · "}
          {uptime.shortDays > 0 && `${uptime.shortDays} ${uptime.shortDays === 1 ? "day" : "days"} without full data`}
        </span>
      </p>
    </section>
  )
}

function Legend() {
  return (
    <ul className="text-caption -mt-1 flex flex-wrap gap-x-4 gap-y-1 px-1 text-muted-foreground">
      {([["ok", "All checks passed"], ["failed", "Some failed"], ["gap", "Too few checks to tell"]] as const).map(([state, label]) => (
        <li key={state} className="flex items-center gap-1.5">
          <span aria-hidden className="flex h-3 w-1.5 items-end">
            <span className={cn("w-full rounded-t-[2px]", dayMark[state])} />
          </span>
          {label}
        </li>
      ))}
    </ul>
  )
}

function Incidents({ incidents, clock }: { incidents: Incident[]; clock: ViewClock }) {
  const [all, setAll] = useState(false)
  const shown = all ? incidents : incidents.slice(0, INCIDENTS_SHOWN)
  return (
    <Card title="Outages" hint={incidents.length > 0 ? num(incidents.length) : undefined}>
      {incidents.length === 0 ? (
        <p className="text-meta text-muted-foreground">None recorded in the last {HEALTH_DAYS} days.</p>
      ) : (
        <ul className="motion-list divide-y divide-hairline">
          {shown.map((i, n) => (
            <li key={`${i.target}-${i.startedAt}-${n}`} className="grid gap-0.5 py-2 first:pt-0 last:pb-0">
              <p className="text-body flex flex-wrap items-baseline justify-between gap-x-3">
                <span className={FOREIGN}>{targetName(i.target)}</span>
                <span className={cn("tabular-nums", i.endedAt ? "text-muted-foreground" : "text-destructive")}>
                  {i.endedAt ? formatSpan(Date.parse(i.endedAt) - Date.parse(i.startedAt)) : "Not over yet"}
                </span>
              </p>
              <p className={cn("text-caption text-muted-foreground tabular-nums", FOREIGN)}>
                {clock.when(i.startedAt)}
                {i.error && ` · ${i.error}`}
              </p>
            </li>
          ))}
        </ul>
      )}
      {shown.length < incidents.length && <ShowAll onClick={() => setAll(true)}>Show all {num(incidents.length)}</ShowAll>}
    </Card>
  )
}

function ShowAll({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <Button variant="outline" size="sm" className="min-h-11 justify-self-start md:min-h-8" onClick={onClick}>
      {children}
    </Button>
  )
}

/* ---------- app errors ---------- */

function Errors({ errors, clock }: { errors: ShiftellaHealth["errors"]; clock: ViewClock }) {
  const [all, setAll] = useState(false)
  if (!errors) {
    return (
      <Card title="App errors">
        <p className="text-meta text-muted-foreground">Shiftella&apos;s answer had no error reports in it.</p>
      </Card>
    )
  }
  const daily = errorDays(errors.days, clock.now)
  const total = daily.reduce((n, d) => n + d.views, 0)
  const today = daily.at(-1)?.views ?? 0
  const shown = all ? errors.groups : errors.groups.slice(0, GROUPS_SHOWN)
  const unreadable = errors.unreadable > 0 && (
    <p className="text-caption text-muted-foreground">
      {errors.unreadable === 1 ? "1 more report" : `${num(errors.unreadable)} more reports`} couldn&apos;t be read.
    </p>
  )

  if (total === 0 && errors.groups.length === 0) {
    return (
      <Card title="App errors">
        <p className="text-meta text-muted-foreground">None reported in the last {HEALTH_DAYS} days.</p>
        {unreadable}
      </Card>
    )
  }
  return (
    <Card title="App errors" hint={`${num(today)} today · ${num(total)} in ${HEALTH_DAYS} days`}>
      <DailyBars daily={daily} height="h-24" noun={["error", "errors"]} zone="Prague" />
      <ul className="motion-list divide-y divide-hairline" aria-label="Errors by cause, latest first">
        {shown.map((g, n) => (
          <ErrorRow key={`${g.fingerprint}-${g.kind}-${g.name}-${n}`} group={g} clock={clock} />
        ))}
      </ul>
      {shown.length < errors.groups.length && <ShowAll onClick={() => setAll(true)}>Show all {num(errors.groups.length)}</ShowAll>}
      {unreadable}
      <p className="text-caption text-muted-foreground">
        Anonymous, and sent without signing in: anyone could have written these texts.
      </p>
    </Card>
  )
}

function ErrorRow({ group: g, clock }: { group: AppErrorGroup; clock: ViewClock }) {
  const where = [g.route, g.platforms.join(", ")].filter(Boolean).join(" · ")
  return (
    <li>
      <details className="group/error">
        <summary className="flex min-h-11 cursor-pointer list-none items-start gap-3 rounded-lg py-2.5 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
          <span
            className={cn(
              "mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg [&_svg]:size-3.5",
              g.kind === "render" ? "bg-error-surface text-destructive" : "bg-warning-surface text-warning-text",
            )}
          >
            <Bug />
          </span>
          <span className="grid min-w-0 flex-1 gap-0.5">
            <span className={cn("text-body-strong line-clamp-2 group-open/error:line-clamp-none group-open/error:whitespace-pre-line", FOREIGN)}>{[g.name, g.message].filter(Boolean).join(": ")}</span>
            <span className={cn("text-caption line-clamp-2 text-muted-foreground tabular-nums", FOREIGN)}>
              <span className="text-foreground">
                {errorKindLabels[g.kind]} ×{num(g.count)}
              </span>{" "}
              · {clock.ago(g.lastAt)}
              {where && ` · ${where}`}
            </span>
          </span>
          <ChevronDown className="mt-1.5 size-4 shrink-0 text-muted-foreground transition-transform group-open/error:rotate-180" />
        </summary>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-2 pb-3 sm:pl-10">
          <dl className="text-caption grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-muted-foreground tabular-nums">
            <Fact label="Last">{clock.when(g.lastAt)}</Fact>
            {g.firstAt && <Fact label="First">{clock.when(g.firstAt)}</Fact>}
            {g.route && <Fact label="Screen">{g.route}</Fact>}
            {g.platforms.length > 0 && <Fact label="Platforms">{g.platforms.join(", ")}</Fact>}
            {g.versions.length > 0 && <Fact label="Versions">{g.versions.join(", ")}</Fact>}
            {g.systems.length > 0 && <Fact label="Systems">{g.systems.join(", ")}</Fact>}
          </dl>
          {g.stack ? (
            <pre
              tabIndex={0}
              aria-label="Stack trace"
              className="text-caption max-h-64 overflow-auto rounded-lg bg-field p-3 font-mono whitespace-pre-wrap outline-none [overflow-wrap:anywhere] focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              {g.stack}
            </pre>
          ) : (
            <p className="text-caption text-muted-foreground">No stack was recorded.</p>
          )}
        </div>
      </details>
    </li>
  )
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt>{label}</dt>
      <dd className={cn("text-foreground", FOREIGN)}>{children}</dd>
    </>
  )
}

/* ---------- security and jobs ---------- */

function Security({ security, clock }: { security: ShiftellaHealth["security"]; clock: ViewClock }) {
  const checks = security?.checks ?? []
  const passed = checks.length - checksToLookAt(checks)
  return (
    <Card id="security" title="Security check" hint={checks.length > 0 ? `${passed} of ${checks.length} passed` : undefined}>
      {checks.length === 0 ? (
        <p className="text-meta text-muted-foreground">Shiftella&apos;s answer had no security check in it.</p>
      ) : (
        <ul className="grid gap-2">
          {[...checks]
            .sort((a, b) => Number(a.ok) - Number(b.ok))
            .map((c, n) => (
              <SecurityRow key={`${c.id}-${n}`} check={c} />
            ))}
        </ul>
      )}
      {security?.checkedAt && <p className="text-caption text-muted-foreground tabular-nums">Production database, checked {clock.ago(security.checkedAt)}</p>}
    </Card>
  )
}

function SecurityRow({ check }: { check: SecurityCheck }) {
  const Icon = check.ok ? CircleCheckIcon : TriangleAlertIcon
  return (
    <li className="flex items-start gap-2">
      <Icon aria-label={check.ok ? "Passed" : "Needs a look"} className={cn("mt-0.5 size-4 shrink-0", check.ok ? "text-emerald-600 dark:text-emerald-400" : "text-destructive")} />
      <div className="grid min-w-0 flex-1 gap-1">
        <p className={cn("text-meta", check.ok ? "text-muted-foreground" : "text-foreground", FOREIGN)}>{check.label}</p>
        {check.findings.length > 0 && (
          <ul className="text-caption grid max-h-48 gap-1 overflow-y-auto rounded-lg bg-field p-2 font-mono" tabIndex={0} aria-label="Found">
            {check.findings.map((f, n) => (
              <li key={n} className={FOREIGN}>
                {f}
              </li>
            ))}
          </ul>
        )}
      </div>
    </li>
  )
}

const jobLabels: Record<JobState, (j: Job) => string> = {
  ok: (j) => (j.lastStatus && j.lastStatus !== "succeeded" ? j.lastStatus : "OK"),
  failed: (j) => (j.failed24h > 1 ? `Failed, ${num(j.failed24h)} in 24 h` : "Failed"),
  flaky: (j) => `${num(j.failed24h)} failed in 24 h`,
  paused: () => "Paused",
  never: () => "No runs yet",
}
const jobTone: Record<JobState, string> = {
  ok: "text-muted-foreground",
  failed: "text-destructive",
  flaky: "text-warning-text",
  paused: "text-warning-text",
  never: "text-muted-foreground",
}

function Jobs({ jobs, clock }: { jobs: Job[] | null; clock: ViewClock }) {
  return (
    <Card id="jobs" title="Scheduled jobs" hint={jobs?.length ? "times in UTC" : undefined}>
      {!jobs?.length ? (
        <p className="text-meta text-muted-foreground">{jobs ? "No jobs are scheduled." : "Shiftella's answer had no jobs in it."}</p>
      ) : (
        <ul className="divide-y divide-hairline">
          {sortJobs(jobs).map((j, n) => {
            const state = jobState(j)
            return (
              <li key={`${j.name}-${n}`} className="grid gap-0.5 py-2 first:pt-0 last:pb-0">
                <p className="text-meta flex items-baseline justify-between gap-3">
                  <span className={FOREIGN}>{j.name}</span>
                  <span className={cn("shrink-0 tabular-nums", jobTone[state])}>{jobLabels[state](j)}</span>
                </p>
                <p className={cn("text-caption text-muted-foreground tabular-nums", FOREIGN)}>
                  {j.scheduleText ?? j.schedule}
                  {j.lastAt && ` · ran ${clock.ago(j.lastAt)}`}
                </p>
              </li>
            )
          })}
        </ul>
      )}
    </Card>
  )
}
