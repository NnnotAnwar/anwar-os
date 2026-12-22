// osbot's rain and air alerts: when a shower is about to start after a dry
// spell, and when the air turns poor. Pure (no fetch, no clock, no database):
// src/modules/weather/osbot.ts brings the data, the settings and what was sent.
//
// Times are the place's local wall-clock "YYYY-MM-DDTHH:mm", as Open-Meteo
// gives them; arithmetic treats them as UTC, so the one night a year a clock
// changes an episode may look an hour longer or shorter. Harmless here.
import { degrees, type Precip } from "./forecast"
import type { AirHour, Slot } from "./nowcast"

/** A 15-minute slot counts as wet from this much precipitation (≈ 0.8 mm an hour: you'd want a hood). */
export const WET_MM = 0.2
/** …or this much snow (cm). */
export const WET_SNOW_CM = 0.2
/** Rain separated by at least this long dry is a new episode; one alert per episode. */
export const DRY_GAP_MINUTES = 120
/** How far ahead a start is announced. With a poll every 10 minutes the alert comes 35–45 min ahead. */
export const LEAD_MINUTES = 45
export const SLOT_MINUTES = 15
/** European AQI from which the air counts as poor (60–80 poor, 80–100 very poor, above extremely poor). */
export const POOR_AQI = 60
/** How far ahead poor air is announced, hours. */
export const AIR_LEAD_HOURS = 2

/** Minutes since the epoch of a local "YYYY-MM-DDTHH:mm", read as UTC (only differences matter). */
export function minutesOf(local: string) {
  const [date, time = "00:00"] = local.split("T")
  const [y, mo, d] = date!.split("-").map(Number)
  const [h, mi] = time.split(":").map(Number)
  return Date.UTC(y!, mo! - 1, d!, h!, mi!) / 60_000
}

/** The local "YYYY-MM-DDTHH:mm" `minutes` after the epoch (the inverse of minutesOf). */
export function localOf(minutes: number) {
  return new Date(minutes * 60_000).toISOString().slice(0, 16)
}

const isStorm = (code: number) => code >= 95 && code <= 99

/**
 * Wet enough to matter: the amount, not the code alone (ICON-D2 often puts a
 * rain code on a slot with 0.0 mm). A thunderstorm code counts by itself.
 */
export function isWet(s: Slot) {
  return s.mm >= WET_MM || s.snow >= WET_SNOW_CM || isStorm(s.code)
}

export type Intensity = "light" | "moderate" | "heavy"

export type Episode = {
  kind: Precip
  /** When it starts: the wet slot's start (its stamp minus 15 minutes), local "YYYY-MM-DDTHH:mm". */
  start: string
  /** When the last wet slot ends. */
  end: string
  /** Still wet at the end of the data: "from 16:45" instead of a range. */
  openEnded: boolean
  /** Minutes from now to the start (0 or a little below once it has begun). */
  lead: number
  /** Water over the episode, mm (rain + snow as water), and snowfall, cm. */
  mm: number
  snowCm: number
  intensity: Intensity
  /** At the start, °C. */
  temp: number | null
}

/** Rain (mm an hour): light below 2.5, heavy from 7.6 (the usual meteorological bands). Snow (cm an hour): 1 and 4. */
export function intensityOf(kind: Precip, peakMmPerHour: number, peakSnowCmPerHour: number): Intensity {
  if (kind === "snow") return peakSnowCmPerHour >= 4 ? "heavy" : peakSnowCmPerHour >= 1 ? "moderate" : "light"
  return peakMmPerHour >= 7.6 ? "heavy" : peakMmPerHour >= 2.5 ? "moderate" : "light"
}

/**
 * The rain, snow or storm starting within LEAD_MINUTES of `nowLocal` after at
 * least DRY_GAP_MINUTES dry, or null: dry ahead, too far off, or already
 * raining (then it's the same episode, which had its alert, or started before
 * anyone could be warned). The episode runs on across dry gaps shorter than
 * DRY_GAP_MINUTES.
 */
export function upcomingEpisode(slots: readonly Slot[], nowLocal: string): Episode | null {
  const sorted = [...slots].sort((a, b) => a.time.localeCompare(b.time))
  const now = minutesOf(nowLocal)
  // The first wet slot that hasn't ended yet (the current one included).
  const first = sorted.findIndex((s) => minutesOf(s.time) > now && isWet(s))
  if (first === -1) return null
  const startAt = minutesOf(sorted[first]!.time) - SLOT_MINUTES
  if (startAt > now + LEAD_MINUTES) return null
  // Wet in the two hours before: it's raining already, not starting.
  const wetBefore = sorted.some((s, i) => i < first && isWet(s) && minutesOf(s.time) > startAt - DRY_GAP_MINUTES)
  if (wetBefore) return null

  let last = first
  for (let i = first + 1; i < sorted.length; i++) {
    const s = sorted[i]!
    if (!isWet(s)) continue
    if (minutesOf(s.time) - SLOT_MINUTES - minutesOf(sorted[last]!.time) >= DRY_GAP_MINUTES) break
    last = i
  }
  const wet = sorted.slice(first, last + 1)
  const mm = wet.reduce((sum, s) => sum + s.mm, 0)
  const rain = wet.reduce((sum, s) => sum + s.rain, 0)
  const snowCm = wet.reduce((sum, s) => sum + s.snow, 0)
  // Open-Meteo: 7 cm of snow ≈ 10 mm of water.
  const kind: Precip = wet.some((s) => isStorm(s.code)) ? "storm" : (snowCm * 10) / 7 > rain ? "snow" : "rain"
  const peakMm = Math.max(...wet.map((s) => s.mm)) * (60 / SLOT_MINUTES)
  const peakSnow = Math.max(...wet.map((s) => s.snow)) * (60 / SLOT_MINUTES)
  return {
    kind,
    start: localOf(startAt),
    end: sorted[last]!.time,
    openEnded: last === sorted.length - 1,
    lead: startAt - now,
    mm,
    snowCm,
    intensity: intensityOf(kind, peakMm, peakSnow),
    temp: sorted[first]!.temp,
  }
}

/** The delivery key of an episode: its start, "2026-12-22T16:45". */
export const episodeKey = (e: Pick<Episode, "start">) => e.start

/**
 * Every key an alert for the same episode could have been sent under: starts
 * within DRY_GAP_MINUTES either side, 15 minutes apart. A forecast that moves
 * the start from 16:45 to 17:00 between two polls is still the same shower.
 */
export function episodeKeys(e: Pick<Episode, "start">) {
  const at = minutesOf(e.start)
  const keys: string[] = []
  for (let m = at - DRY_GAP_MINUTES; m <= at + DRY_GAP_MINUTES; m += SLOT_MINUTES) keys.push(localOf(m))
  return keys
}

// --- wording ------------------------------------------------------------------------------

export const EMOJI: Record<Precip, string> = { rain: "🌧", snow: "❄️", storm: "⛈" }
const NOUN: Record<Precip, string> = { rain: "rain", snow: "snow", storm: "Thunderstorm" }

/** "in ~30 min" (to the nearest 5), or "starting now" within 5 minutes. */
export function leadPhrase(lead: number) {
  if (lead <= 5) return "starting now"
  return `in ~${Math.max(5, Math.round(lead / 5) * 5)} min`
}

/** "0.6", "2", "12": a decimal only below 1. */
function amount(n: number) {
  return n < 1 ? (Math.round(n * 10) / 10 || 0.1).toFixed(1) : String(Math.round(n))
}

export type AlertText = { emoji: string; title: string; detail: string }

/**
 * "🌧 Light rain in ~30 min · 16:45–18:00, up to 2 mm · 12°" as its parts
 * (the bot bolds the title). A storm keeps its rain's intensity in the detail.
 */
export function episodeText(e: Episode): AlertText {
  const title =
    e.kind === "storm"
      ? `${NOUN.storm} ${leadPhrase(e.lead)}`
      : `${e.intensity[0]!.toUpperCase()}${e.intensity.slice(1)} ${NOUN[e.kind]} ${leadPhrase(e.lead)}`
  const span = e.openEnded ? `from ${e.start.slice(11)}` : `${e.start.slice(11)}–${e.end.slice(11)}`
  const much = e.kind === "snow" ? `up to ${amount(e.snowCm)} cm` : `up to ${amount(e.mm)} mm`
  const parts = [e.kind === "storm" ? `${span}, ${e.intensity} rain, ${much}` : `${span}, ${much}`]
  if (e.temp !== null) parts.push(degrees(e.temp))
  return { emoji: EMOJI[e.kind], title, detail: parts.join(" · ") }
}

// --- air ----------------------------------------------------------------------------------

/** The European AQI's band names. */
export function airBand(aqi: number) {
  if (aqi < 20) return "good"
  if (aqi < 40) return "fair"
  if (aqi < POOR_AQI) return "moderate"
  if (aqi < 80) return "poor"
  if (aqi <= 100) return "very poor"
  return "extremely poor"
}

export type BadAir = {
  /** The first poor hour, local "YYYY-MM-DDTHH:mm". */
  from: string
  /** Poor this hour already. */
  now: boolean
  /** The worst of the poor stretch (up to 6 hours from `from`). */
  peak: number
  band: string
}

/** Poor air (AQI ≥ 60) this hour or within AIR_LEAD_HOURS, or null. */
export function upcomingBadAir(hours: readonly AirHour[], nowLocal: string): BadAir | null {
  const thisHour = minutesOf(`${nowLocal.slice(0, 13)}:00`)
  const ahead = [...hours]
    .sort((a, b) => a.time.localeCompare(b.time))
    .filter((h) => minutesOf(h.time) >= thisHour)
  const first = ahead.findIndex((h) => minutesOf(h.time) <= thisHour + AIR_LEAD_HOURS * 60 && h.aqi >= POOR_AQI)
  if (first === -1) return null
  const stretch: AirHour[] = []
  for (const h of ahead.slice(first, first + 6)) {
    if (h.aqi < POOR_AQI) break
    stretch.push(h)
  }
  const peak = Math.round(Math.max(...stretch.map((h) => h.aqi)))
  const from = ahead[first]!.time
  return { from, now: minutesOf(from) === thisHour, peak, band: airBand(peak) }
}

/** "😷 Air is getting bad · AQI 85 (very poor) from 18:00" (or "Air is bad · AQI 72 (poor) now"). */
export function airText(a: BadAir): AlertText {
  return {
    emoji: "😷",
    title: a.now ? "Air is bad" : "Air is getting bad",
    detail: `AQI ${a.peak} (${a.band}) ${a.now ? "now" : `from ${a.from.slice(11)}`}`,
  }
}

