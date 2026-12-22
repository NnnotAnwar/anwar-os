// How long a warranty runs. Pure; client-safe.
//
// In Czechia a consumer gets 24 months on new goods by law (občanský zákoník
// § 2165), so that is the default; a shop or maker may give more (36, 60…),
// and some things carry a fixed end date instead (an extended warranty card).

import { addMonthsIso } from "./dates"

/** The statutory 24 months. */
export const DEFAULT_MONTHS = 24
/** The quick choices in the form. */
export const MONTH_PRESETS = [12, 24, 36, 60] as const
export const MAX_MONTHS = 600

/** The last day covered: the purchase day plus `months`. */
export function endsOnFor(purchasedOn: string, months: number) {
  return addMonthsIso(purchasedOn, months)
}

/** "2 years", "18 months", "1 year", "1 month". */
export function monthsLabel(months: number) {
  if (months % 12 === 0) {
    const years = months / 12
    return years === 1 ? "1 year" : `${years} years`
  }
  return months === 1 ? "1 month" : `${months} months`
}

/** "2 years", or "Custom end date" when the end was picked by hand. */
export function periodLabel(months: number | null) {
  return months === null ? "Custom end date" : monthsLabel(months)
}
