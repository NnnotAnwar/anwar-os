import "server-only"
import { z } from "zod"
import { asViewer } from "@/core/auth"
import { defineAction } from "@/core/module"
import type { Tx } from "@/db"
import { weatherSettings } from "@/db/schema"
import { forecastAt, searchPlaces } from "./client"
import { briefWeather, weatherToday, type BriefWeather, type WeatherToday } from "./lib/forecast"
import { DEFAULT_PLACE, placeInput, searchInput, type Place } from "./lib/places"

/** The viewer's place (RLS scopes the row), or Prague when they never picked one. */
export async function readPlace(tx: Tx): Promise<Place & { saved: boolean }> {
  const [row] = await tx
    .select({
      name: weatherSettings.place,
      region: weatherSettings.region,
      latitude: weatherSettings.latitude,
      longitude: weatherSettings.longitude,
      timezone: weatherSettings.timezone,
    })
    .from(weatherSettings)
  return row ? { ...row, saved: true } : { ...DEFAULT_PLACE, saved: false }
}

/** The viewer's place and today's weather there; `weather` is null when the forecast is unavailable. */
export async function currentWeather(now = new Date()): Promise<{ place: Place & { saved: boolean }; weather: WeatherToday | null }> {
  const place = await asViewer(readPlace)
  const forecast = await forecastAt(place)
  return { place, weather: forecast && weatherToday(forecast, now) }
}

export const actions = {
  getPlace: defineAction({
    description: "Where the owner's weather is for (city, region, coordinates, time zone). Prague until they pick another place.",
    kind: "read",
    input: z.object({}),
    handler: async () => asViewer(readPlace),
  }),

  today: defineAction({
    description:
      "Today's weather at the owner's place: now, today's high/low, when rain or snow is likely today (spell), the remaining hours and the next few days. Temperatures in °C. weather is null when the forecast is unavailable.",
    kind: "read",
    input: z.object({}),
    handler: async () => currentWeather(),
  }),

  brief: defineAction({
    description: "One line of weather for osbot's morning brief (emoji, today's high/low, 'rain from 15:00'), or null when unavailable.",
    kind: "read",
    input: z.object({}),
    handler: async (): Promise<BriefWeather | null> => {
      const { place, weather } = await currentWeather()
      return weather && briefWeather(weather, place.name)
    },
  }),

  searchPlaces: defineAction({
    description: "Finds places by city name (Open-Meteo geocoding), best match first, to pass to setPlace.",
    kind: "read",
    input: searchInput,
    handler: async ({ query }) => searchPlaces(query),
  }),

  setPlace: defineAction({
    description: "Sets where the owner's weather is for. Pass a place from searchPlaces as is.",
    kind: "write",
    input: placeInput,
    handler: async (place) =>
      asViewer(async (tx) => {
        const values = {
          place: place.name,
          region: place.region,
          latitude: place.latitude,
          longitude: place.longitude,
          timezone: place.timezone,
        }
        await tx.insert(weatherSettings).values(values).onConflictDoUpdate({ target: weatherSettings.ownerId, set: values })
        return readPlace(tx)
      }),
  }),

  resetPlace: defineAction({
    description: "Goes back to the default place (Prague).",
    kind: "write",
    input: z.object({}),
    handler: async () =>
      asViewer(async (tx) => {
        await tx.delete(weatherSettings)
        return readPlace(tx)
      }),
  }),
}
