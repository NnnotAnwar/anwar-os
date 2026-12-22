import "server-only"
import { z } from "zod"
import { asViewer } from "@/core/auth"
import { defineAction } from "@/core/module"
import type { Tx } from "@/db"
import { weatherAlertSettings, weatherSettings } from "@/db/schema"
import { forecastAt, searchPlaces } from "./client"
import { alertSettingsInput, DEFAULT_ALERT_SETTINGS, type AlertSettings, type AlertSettingsInput } from "./lib/alert-settings"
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

/** The viewer's rain / air alert settings (osbot), or the defaults when they never changed them. */
export async function readAlertSettings(tx: Tx): Promise<AlertSettings> {
  const [row] = await tx
    .select({
      enabled: weatherAlertSettings.enabled,
      air: weatherAlertSettings.air,
      weekdays: weatherAlertSettings.weekdays,
      weekend: weatherAlertSettings.weekend,
      beforeEvents: weatherAlertSettings.beforeEvents,
      mutedOn: weatherAlertSettings.mutedOn,
    })
    .from(weatherAlertSettings)
  return row ?? DEFAULT_ALERT_SETTINGS
}

/** Saves the alert settings (the muted day stays as it is). */
export async function saveAlertSettings(input: AlertSettingsInput): Promise<AlertSettings> {
  return asViewer(async (tx) => {
    await tx.insert(weatherAlertSettings).values(input).onConflictDoUpdate({ target: weatherAlertSettings.ownerId, set: input })
    return readAlertSettings(tx)
  })
}

/** "Mute today" (`day` = the owner's date) or, with null, unmute. */
export async function setAlertsMuted(day: string | null): Promise<AlertSettings> {
  return asViewer(async (tx) => {
    await tx
      .insert(weatherAlertSettings)
      .values({ mutedOn: day })
      .onConflictDoUpdate({ target: weatherAlertSettings.ownerId, set: { mutedOn: day } })
    return readAlertSettings(tx)
  })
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

  alertSettings: defineAction({
    description:
      "osbot's rain/snow/storm and bad-air alerts in Telegram: on/off, the alert windows (owner's clock, weekdays and weekend), whether an hour before calendar events with a location counts too, and the day muted (mutedOn). Never 22:00–07:00.",
    kind: "read",
    input: z.object({}),
    handler: async () => asViewer(readAlertSettings),
  }),

  setAlertSettings: defineAction({
    description:
      "Sets osbot's rain and air alerts: enabled (rain/snow/storm), air (poor air quality), weekdays and weekend windows ([{from:'07:00',to:'09:30'}], at most 3 each, [] for none), beforeEvents.",
    kind: "write",
    input: alertSettingsInput,
    handler: async (input) => saveAlertSettings(input),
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
