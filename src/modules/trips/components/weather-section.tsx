import { degrees } from "@/modules/weather/lib/forecast"
import { ConditionIcon, WeatherIcon } from "@/modules/weather/components/condition-icon"
import { formatDate, formatDay } from "../lib/dates"
import type { TripWeather } from "../schema"
import { Section } from "./bits"

/** The forecast at each destination over the trip's days, once they're within the forecast's reach (about 6 days). */
export function WeatherSection({ weather }: { weather: TripWeather | null }) {
  const note =
    weather === null
      ? "The forecast isn't available right now. Try again later."
      : weather.length === 0
        ? "Add a destination (Edit) to see the forecast there."
        : weather.every((w) => w.forecast.state === "past")
          ? "The trip is over."
          : null
  if (note || !weather)
    return (
      <Section id="weather" title="Weather" icon={WeatherIcon}>
        <p className="text-meta text-muted-foreground">{note}</p>
      </Section>
    )
  return (
    <Section id="weather" title="Weather" icon={WeatherIcon}>
      <div className="grid gap-4">
        {weather.map(({ place, forecast }) => (
          <div key={`${place.latitude},${place.longitude}`} className="grid gap-2">
            {weather.length > 1 && <h3 className="text-eyebrow text-muted-foreground">{place.name}</h3>}
            {forecast.state === "forecast" ? (
              <ol className="motion-list grid grid-cols-3 gap-1.5 sm:grid-cols-6" aria-label={`Forecast for ${place.name}`}>
                {forecast.days.map((d) => (
                  <li key={d.date} className="grid justify-items-center gap-1 rounded-lg bg-track/60 px-1 py-2 text-center">
                    <span className="text-caption text-muted-foreground">{formatDay(d.date).replace(/ \S+$/, "")}</span>
                    <ConditionIcon icon={d.condition.icon} label={d.condition.label} className="size-6" />
                    <span className="text-small tabular-nums">
                      {degrees(d.high)} <span className="text-muted-foreground">{degrees(d.low)}</span>
                    </span>
                    {(d.chance ?? 0) >= 30 && <span className="text-caption text-sky-700 tabular-nums dark:text-sky-300">{d.chance}%</span>}
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-meta text-muted-foreground">
                {forecast.state === "later"
                  ? `${weather.length > 1 ? "" : `${place.name}: `}the forecast reaches the first day from ${formatDate(forecast.from)}.`
                  : forecast.state === "past"
                    ? "The trip is over."
                    : "The forecast isn't available right now. Try again later."}
              </p>
            )}
          </div>
        ))}
      </div>
      <p className="text-caption text-muted-foreground">Forecast by Open-Meteo.</p>
    </Section>
  )
}
