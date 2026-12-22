// Day arithmetic for warranties. ISO days ("2026-12-22") at UTC, so a day
// never shifts; the shared helpers come from the documents module. Pure;
// client-safe.
import { addDaysIso, daysBetween, formatDate, formatShortDate, isIsoDay, ownerClock } from "@/modules/documents/lib/dates"

export { addDaysIso, daysBetween, formatDate, formatShortDate, isIsoDay, ownerClock }

const at = (iso: string) => new Date(`${iso}T00:00:00Z`)

/**
 * `iso` plus `months` calendar months; the day is clamped to the month's last
 * (31 Aug + 6 months = 28/29 Feb), the way a warranty period is read.
 */
export function addMonthsIso(iso: string, months: number) {
  const d = at(iso)
  const year = d.getUTCFullYear()
  const month = d.getUTCMonth() + months
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return new Date(Date.UTC(year, month, Math.min(d.getUTCDate(), last))).toISOString().slice(0, 10)
}
