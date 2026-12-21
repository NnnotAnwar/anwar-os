import "server-only"
import type { BadgeLoader } from "@/core/module"
import { actions } from "./actions"

/** Birthdays within 3 days, else how many people are overdue for a call; nothing otherwise. */
export const badge: BadgeLoader = async () => {
  const { birthdays, overdue } = await actions.upcoming.handler({ days: 3 })
  if (birthdays.length) {
    return { count: birthdays.length, label: birthdays.some((b) => b.nextBirthday.daysLeft === 0) ? "birthday today" : "birthday soon" }
  }
  if (overdue.length) return { count: overdue.length, label: "to catch up" }
  return null
}
