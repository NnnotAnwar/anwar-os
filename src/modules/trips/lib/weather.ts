// The weather for a trip: the weather module's forecast at each destination,
// cut to the trip's days. The forecast reaches a few days ahead (its window);
// a trip further out says when its first day comes into view. Pure; client-safe.
import { condition, type Condition, type Forecast } from "@/modules/weather/lib/forecast"
import { addDaysIso } from "./dates"

export type TripForecastDay = {
  date: string
  high: number
  low: number
  chance: number | null
  condition: Condition
}

export type TripForecast =
  /** Days of the trip the forecast covers (from today on). */
  | { state: "forecast"; days: TripForecastDay[]; fetchedAt: string }
  /** The trip is further out than the forecast reaches; it covers the first day from `from`. */
  | { state: "later"; from: string }
  /** The trip is over. */
  | { state: "past" }
  /** Open-Meteo didn't answer. */
  | { state: "unavailable" }

/** How far ahead the forecast reaches, in days after today (the weather module asks for 6 days). */
export const WINDOW_DAYS = 5

export function tripForecast(forecast: Forecast | null, startsOn: string, endsOn: string, today: string): TripForecast {
  if (endsOn < today) return { state: "past" }
  const lastCovered = addDaysIso(today, WINDOW_DAYS)
  if (startsOn > lastCovered) return { state: "later", from: addDaysIso(startsOn, -WINDOW_DAYS) }
  if (!forecast) return { state: "unavailable" }
  const from = startsOn > today ? startsOn : today
  const days = forecast.days
    .filter((d) => d.date >= from && d.date <= endsOn)
    .map((d) => ({
      date: d.date,
      high: d.high,
      low: d.low,
      chance: d.chance,
      condition: condition(d.code),
    }))
  if (!days.length) return { state: "unavailable" }
  return { state: "forecast", days, fetchedAt: forecast.fetchedAt }
}
