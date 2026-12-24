import { Suspense } from "react"
import { connection } from "next/server"
import { Flag, Gift, MapPin } from "@/components/icons"
import { requireMiniAppViewer } from "@/core/mini-app"
import { cn } from "@/lib/utils"
import { actions } from "@/modules/calendar/actions"
import { categoryInfo } from "@/modules/calendar/lib/categories"
import { formatDayMonth, formatTimeRange, formatWeekdayLong } from "@/modules/calendar/lib/format"
import { addDays, startOfLocalDay, wallClock } from "@/modules/calendar/lib/zoned"
import type { Occurrence } from "@/modules/calendar/schema"
import { stillAhead } from "../_lib/today"
import { Empty, ListSkeleton, Section } from "../_components/bits"
import { OpenFullApp } from "@/components/telegram/mini-app-frame"

export const metadata = { title: "Calendar" }

export default function TodayCalendarPage() {
  return (
    <Suspense fallback={<ListSkeleton rows={3} />}>
      <Agenda />
    </Suspense>
  )
}

/**
 * Today's events, read-only (editing lives in the full calendar). Once today
 * has nothing left, tomorrow's events follow, so the evening still shows
 * what's next.
 */
async function Agenda() {
  const viewer = await requireMiniAppViewer("/tg/today/calendar")
  await connection()
  const now = new Date()
  const w = wallClock(now, viewer.timezone)
  const today = { year: w.year, month: w.month, day: w.day }
  const tomorrow = addDays(today, 1)
  const occurrences = await actions.range.handler({
    from: startOfLocalDay(today, viewer.timezone),
    to: startOfLocalDay(addDays(today, 2), viewer.timezone),
  })
  const tomorrowStart = startOfLocalDay(tomorrow, viewer.timezone).getTime()
  const todays = occurrences.filter((o) => new Date(o.start).getTime() < tomorrowStart)
  const tomorrows = occurrences.filter((o) => new Date(o.start).getTime() >= tomorrowStart)
  const showTomorrow = stillAhead(todays, now).length === 0
  const tomorrowAt = new Date(tomorrowStart)

  return (
    <div className="grid gap-5">
      <Section title={formatWeekdayLong(now, viewer.locale, viewer.timezone)} meta={formatDayMonth(now, viewer.locale, viewer.timezone)}>
        {todays.length === 0 ? <Empty>No events today.</Empty> : <EventList events={todays} now={now} timezone={viewer.timezone} />}
      </Section>
      {showTomorrow && (
        <Section title="Tomorrow" meta={formatDayMonth(tomorrowAt, viewer.locale, viewer.timezone)}>
          {tomorrows.length === 0 ? (
            <Empty>Nothing planned yet.</Empty>
          ) : (
            <EventList events={tomorrows} now={now} timezone={viewer.timezone} />
          )}
        </Section>
      )}
      <div className="px-1">
        <OpenFullApp href="/app/calendar" label="Add or change events in Calendar" />
      </div>
    </div>
  )
}

function EventList({ events, now, timezone }: { events: Occurrence[]; now: Date; timezone: string }) {
  return (
    <ul className="motion-list glass divide-y divide-border/60 rounded-xl">
      {events.map((o) => {
        const past = !o.allDay && new Date(o.end) <= now
        const happening = !o.allDay && !past && new Date(o.start) <= now
        const Icon = o.category === "birthday" ? Gift : o.category === "deadline" ? Flag : null
        return (
          <li key={o.key} className={cn("flex min-h-11 items-start gap-3 px-4 py-3", past && "opacity-55")}>
            <span className={cn("mt-2 size-2 shrink-0 rounded-full", categoryInfo[o.category].dot)} aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="text-body break-words">
                {o.title}
                {Icon && <Icon className="ml-1.5 inline size-3.5 align-[-2px] text-text-accent" aria-label={categoryInfo[o.category].label} />}
              </p>
              <p className="text-caption text-muted-foreground tabular-nums">
                {o.allDay ? "All day" : formatTimeRange(new Date(o.start), new Date(o.end), timezone)}
                {happening && <span className="text-text-accent"> · Now</span>}
              </p>
              {o.location && (
                <p className="text-caption mt-0.5 flex items-center gap-1 text-muted-foreground">
                  <MapPin className="size-3 shrink-0" aria-hidden />
                  <span className="truncate">{o.location}</span>
                </p>
              )}
            </div>
          </li>
        )
      })}
    </ul>
  )
}
