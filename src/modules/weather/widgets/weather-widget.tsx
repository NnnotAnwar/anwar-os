import Link from "next/link"
import type { ViewerContext } from "@/core/module"
import { currentWeather } from "../actions"
import { AsOf } from "../components/as-of"
import { NextDays, NowBlock, SpellNote } from "../components/weather-parts"

/**
 * Today: now, today's high/low, "Rain from 15:00, take an umbrella" when it's
 * likely, and the next days. The forecast comes from the server's cache
 * (client.ts), so a slow Open-Meteo only holds this tile, and a dead one
 * leaves a short note instead.
 */
export async function WeatherToday({ ctx }: { ctx: ViewerContext }) {
  const { place, weather } = await currentWeather()
  if (!weather) {
    return (
      <p className="text-meta text-muted-foreground">
        Weather for {place.name} is unavailable right now.{" "}
        <Link href="/app/weather" className="relative text-text-accent underline-offset-4 touch-target hover:underline">
          Change place
        </Link>
      </p>
    )
  }
  return (
    <div className="grid gap-3">
      <NowBlock w={weather} place={place.name} />
      <SpellNote spell={weather.spell} />
      <NextDays days={weather.next} locale={ctx.locale} />
      <AsOf fetchedAt={weather.fetchedAt} timeZone={weather.timezone} locale={ctx.locale} />
    </div>
  )
}
