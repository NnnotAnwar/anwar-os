import "server-only"
import { z } from "zod"
import { asViewer } from "@/core/auth"
import { hasModule, runModuleAction } from "@/core/module-actions"
import type { Occurrence } from "@/modules/calendar/schema"
import { deliveredKeys, recordDeliveries } from "@/modules/osbot/deliveries"
import { readAlertSettings, readPlace, setAlertsMuted } from "./actions"
import { airAt, nowcastAt } from "./client"
import { alertReason, clockAt, EVENT_LEAD_MINUTES, eventNote, isQuiet, type UpcomingEvent } from "./lib/alert-settings"
import { airText, episodeKey, episodeKeys, episodeText, upcomingBadAir, upcomingEpisode, type AlertText } from "./lib/alerts"
import { localTime } from "./lib/forecast"

// What osbot needs for the rain and air alerts: the alerts due now (polled
// every 10 minutes), the ack once sent, and 🔕 Mute today. Runs inside
// actAs(owner) (the osbot API wrapper), so RLS scopes everything to the
// owner. When an alert may go out (windows, events, quiet hours, mute) is
// lib/alert-settings.ts; what counts as rain about to start is lib/alerts.ts.

function baseUrl() {
  return (process.env.BETTER_AUTH_URL ?? "").replace(/\/+$/, "")
}

export type WeatherAlert = AlertText & {
  /** "rain:2026-12-22T16:45" (the episode's start) or "air:2026-12-22" (the day): what alerts/ack takes. */
  key: string
  kind: "rain" | "air"
  /** "Before Dentist at 17:30 · Vinohradská 12" when an event opened the window, else null. */
  note: string | null
}

export type WeatherAlertsDue = {
  /** The owner's day and time. */
  today: string
  time: string
  place: string
  alerts: WeatherAlert[]
  /** The Weather page (↗ Forecast). */
  url: string
}

export const ALERT_KEY = /^(rain):(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})$|^(air):(\d{4}-\d{2}-\d{2})$/

/** Calendar events with a start in the next hour, in the owner's clock; [] without the calendar or on a failure. */
async function upcomingEvents(timezone: string, now: Date): Promise<UpcomingEvent[]> {
  if (!(await hasModule("calendar"))) return []
  try {
    const to = new Date(now.getTime() + EVENT_LEAD_MINUTES * 60_000)
    const occurrences = await runModuleAction<Occurrence[]>("calendar", "range", { from: now.toISOString(), to: to.toISOString() })
    return occurrences.map((o) => {
      const start = new Date(o.start)
      return {
        title: o.title,
        location: o.location,
        allDay: o.allDay,
        time: clockAt(start, timezone).time,
        minutes: Math.round((start.getTime() - now.getTime()) / 60_000),
      }
    })
  } catch (error) {
    console.error("weather alerts: calendar unavailable", error)
    return []
  }
}

/** The alerts due now that osbot hasn't sent yet. Nothing is marked sent until alerts/ack. */
export async function alertsDue(timezone: string, now = new Date()): Promise<WeatherAlertsDue> {
  const clock = clockAt(now, timezone)
  const [settings, place] = await Promise.all([asViewer(readAlertSettings), asViewer(readPlace)])
  const result: WeatherAlertsDue = { today: clock.date, time: clock.time, place: place.name, alerts: [], url: `${baseUrl()}/app/weather` }
  // The cheap refusals first: no calendar or Open-Meteo call for nothing.
  if ((!settings.enabled && !settings.air) || settings.mutedOn === clock.date || isQuiet(clock.time)) return result
  const events = settings.beforeEvents ? await upcomingEvents(timezone, now) : []
  const reason = alertReason(settings, clock, events)
  if (!reason) return result
  const note = reason.kind === "event" ? eventNote(reason.event) : null

  const airSent = settings.air ? (await deliveredKeys("air", [clock.date])).has(clock.date) : true
  const [nowcast, air] = await Promise.all([settings.enabled ? nowcastAt(place) : null, airSent ? null : airAt(place)])

  const episode = nowcast && upcomingEpisode(nowcast.slots, localTime(now, nowcast.timezone))
  if (episode && !(await deliveredKeys("rain", episodeKeys(episode))).size) {
    result.alerts.push({ key: `rain:${episodeKey(episode)}`, kind: "rain", ...episodeText(episode), note })
  }
  const bad = air && upcomingBadAir(air.hours, localTime(now, air.timezone))
  if (bad) result.alerts.push({ key: `air:${clock.date}`, kind: "air", ...airText(bad), note })
  return result
}

export const ackAlertsInput = z.object({
  keys: z.array(z.string().regex(ALERT_KEY, "Expected rain:<YYYY-MM-DDTHH:MM> or air:<YYYY-MM-DD>.")).min(1).max(20),
})

/** Records alerts as sent; repeats are no-ops. */
export async function ackAlerts({ keys }: z.infer<typeof ackAlertsInput>): Promise<{ acked: number }> {
  const of = (kind: "rain" | "air") => keys.filter((k) => k.startsWith(`${kind}:`)).map((k) => k.slice(kind.length + 1))
  const acked = (await recordDeliveries("rain", of("rain"))) + (await recordDeliveries("air", of("air")))
  return { acked }
}

export type MuteResult = { mutedOn: string; label: string }

/** 🔕 Mute today: no more rain or air alerts until the owner's tomorrow. */
export async function muteToday(timezone: string, now = new Date()): Promise<MuteResult> {
  const { date } = clockAt(now, timezone)
  await setAlertsMuted(date)
  return { mutedOn: date, label: "Muted until tomorrow" }
}
