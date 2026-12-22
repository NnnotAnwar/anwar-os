import type { DailyViews } from "../schema"

const dayFormat = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short" })
const weekdayFormat = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" })

export const formatDay = (day: string) => dayFormat.format(new Date(`${day}T00:00:00Z`))
export const formatDayLong = (day: string) => weekdayFormat.format(new Date(`${day}T00:00:00Z`))

/** One bar of the chart: a day, or (on phones, for long periods) a run of days. */
export type Bar = { key: string; label: string; views: number; /** "/day" when `views` is a run's average day. */ per?: string }

export function dailyBars(daily: DailyViews[]): Bar[] {
  return daily.map((d) => ({ key: d.day, label: formatDayLong(d.day), views: d.views }))
}

/**
 * The days summed into runs of seven, counted back from the last day, so the
 * rightmost bar is always the latest full week; a shorter run, if any, comes first.
 * With `average`, each run is its average day instead: for counts that don't
 * add up across days (Shiftella's devices: a phone that opens the app every
 * day is one device, not seven).
 */
export function weeklyBars(daily: DailyViews[], average = false): Bar[] {
  const bars: Bar[] = []
  for (let end = daily.length; end > 0; end -= 7) {
    const run = daily.slice(Math.max(0, end - 7), end)
    const first = run[0]!.day
    const last = run.at(-1)!.day
    const sum = run.reduce((total, d) => total + d.views, 0)
    bars.unshift({
      key: first,
      label: first === last ? formatDay(first) : `${formatDay(first)} – ${formatDay(last)}`,
      views: average ? Math.round(sum / run.length) : sum,
      ...(average && run.length > 1 ? { per: "/day" } : {}),
    })
  }
  return bars
}
