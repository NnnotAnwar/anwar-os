import type { DailyViews } from "../schema"

const dayFormat = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short" })
const weekdayFormat = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" })

export const formatDay = (day: string) => dayFormat.format(new Date(`${day}T00:00:00Z`))
export const formatDayLong = (day: string) => weekdayFormat.format(new Date(`${day}T00:00:00Z`))

/** One bar of the chart: a day, or (on phones, for long periods) a run of days. */
export type Bar = { key: string; label: string; views: number }

export function dailyBars(daily: DailyViews[]): Bar[] {
  return daily.map((d) => ({ key: d.day, label: formatDayLong(d.day), views: d.views }))
}

/**
 * The days summed into runs of seven, counted back from the last day, so the
 * rightmost bar is always the latest full week; a shorter run, if any, comes first.
 */
export function weeklyBars(daily: DailyViews[]): Bar[] {
  const bars: Bar[] = []
  for (let end = daily.length; end > 0; end -= 7) {
    const run = daily.slice(Math.max(0, end - 7), end)
    const first = run[0]!.day
    const last = run.at(-1)!.day
    bars.unshift({
      key: first,
      label: first === last ? formatDay(first) : `${formatDay(first)} – ${formatDay(last)}`,
      views: run.reduce((sum, d) => sum + d.views, 0),
    })
  }
  return bars
}
