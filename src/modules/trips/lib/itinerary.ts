// The plan, day by day. Items sort by day, then time (untimed ones after the
// timed), then when they were added. A stay or a night train that spans days
// shows on its first day, and as "until …" on the days it carries on to.
// Pure; client-safe.
import type { TripItemKind } from "@/db/schema/trips"
import { daysOf } from "./dates"

export type PlanItem = {
  id: string
  kind: TripItemKind
  title: string
  day: string
  /** "09:30" or null. */
  startTime: string | null
  endsOn: string | null
  endTime: string | null
  address: string
  bookingRef: string
  url: string
  notes: string
  createdAt: string
}

export const itemKindLabels: Record<TripItemKind, string> = {
  transport: "Transport",
  stay: "Stay",
  activity: "Activity",
  other: "Other",
}

export const itemKindEmoji: Record<TripItemKind, string> = {
  transport: "🚆",
  stay: "🏨",
  activity: "📍",
  other: "📝",
}

export function compareItems(a: PlanItem, b: PlanItem) {
  if (a.day !== b.day) return a.day.localeCompare(b.day)
  if (a.startTime !== b.startTime) {
    if (a.startTime === null) return 1
    if (b.startTime === null) return -1
    return a.startTime.localeCompare(b.startTime)
  }
  return a.createdAt.localeCompare(b.createdAt) || a.title.localeCompare(b.title)
}

export type PlanDay = {
  day: string
  /** 1-based day of the trip. */
  number: number
  items: PlanItem[]
  /** Items that began on an earlier day and carry on into this one (a stay, a night train). */
  continuing: PlanItem[]
}

export type Plan = {
  days: PlanDay[]
  /** Items on days outside the trip's dates (after the dates moved). */
  outside: PlanItem[]
}

export function planByDay(items: PlanItem[], startsOn: string, endsOn: string): Plan {
  const sorted = [...items].sort(compareItems)
  const days = daysOf(startsOn, endsOn).map((day, i): PlanDay => ({
    day,
    number: i + 1,
    items: sorted.filter((item) => item.day === day),
    continuing: sorted.filter((item) => item.day < day && item.endsOn !== null && item.endsOn >= day),
  }))
  return {
    days,
    outside: sorted.filter((item) => item.day < startsOn || item.day > endsOn),
  }
}

/** The plan's first item (by day and time), e.g. for the reminder the evening before. */
export function firstItem(items: PlanItem[]): PlanItem | null {
  return [...items].sort(compareItems)[0] ?? null
}

/** What's on `day`: items starting then, and the ones ending then (a check-out), in time order. */
export function itemsOn(items: PlanItem[], day: string): { item: PlanItem; ending: boolean }[] {
  const starting = items.filter((item) => item.day === day).map((item) => ({ item, ending: false, time: item.startTime }))
  const ending = items.filter((item) => item.day < day && item.endsOn === day).map((item) => ({ item, ending: true, time: item.endTime }))
  return [...starting, ...ending]
    .sort((a, b) => {
      if (a.time !== b.time) {
        if (a.time === null) return 1
        if (b.time === null) return -1
        return a.time.localeCompare(b.time)
      }
      return compareItems(a.item, b.item)
    })
    .map(({ item, ending: isEnding }) => ({ item, ending: isEnding }))
}

/** "09:30", "09:30–11:00", "from 15:00 · until Thu 11:00" style time text for an item on its first day. */
export function timeLabel(item: Pick<PlanItem, "startTime" | "endTime" | "endsOn" | "day">) {
  if (!item.startTime) return item.endTime && !item.endsOn ? `until ${item.endTime}` : ""
  if (item.endTime && (!item.endsOn || item.endsOn === item.day)) return `${item.startTime}–${item.endTime}`
  return item.startTime
}
