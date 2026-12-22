// TZIDs that aren't IANA names, as Outlook / Exchange (Windows zone names,
// "W. Europe Standard Time") and old Lightning ("/mozilla.org/…/Europe/Prague")
// write them, turned into a zone Intl knows. Pure; ics-parse.ts uses it.
// Without this every such time was read in the owner's zone: an event at
// 09:00 New York time showed at 09:00 Prague time.

import { isValidTimeZone, offsetMinutes } from "./zoned"

/** The common Windows zone names (CLDR windowsZones, territory 001). */
const WINDOWS: Record<string, string> = {
  "Dateline Standard Time": "Etc/GMT+12",
  "Hawaiian Standard Time": "Pacific/Honolulu",
  "Alaskan Standard Time": "America/Anchorage",
  "Pacific Standard Time": "America/Los_Angeles",
  "US Mountain Standard Time": "America/Phoenix",
  "Mountain Standard Time": "America/Denver",
  "Central Standard Time": "America/Chicago",
  "Central Standard Time (Mexico)": "America/Mexico_City",
  "Canada Central Standard Time": "America/Regina",
  "Eastern Standard Time": "America/New_York",
  "US Eastern Standard Time": "America/Indiana/Indianapolis",
  "SA Pacific Standard Time": "America/Bogota",
  "Atlantic Standard Time": "America/Halifax",
  "Newfoundland Standard Time": "America/St_Johns",
  "E. South America Standard Time": "America/Sao_Paulo",
  "Argentina Standard Time": "America/Argentina/Buenos_Aires",
  "Pacific SA Standard Time": "America/Santiago",
  "Azores Standard Time": "Atlantic/Azores",
  "UTC": "Etc/UTC",
  "GMT Standard Time": "Europe/London",
  "Greenwich Standard Time": "Atlantic/Reykjavik",
  "Morocco Standard Time": "Africa/Casablanca",
  "W. Europe Standard Time": "Europe/Berlin",
  "Central Europe Standard Time": "Europe/Budapest",
  "Central European Standard Time": "Europe/Warsaw",
  "Romance Standard Time": "Europe/Paris",
  "W. Central Africa Standard Time": "Africa/Lagos",
  "GTB Standard Time": "Europe/Bucharest",
  "FLE Standard Time": "Europe/Kiev",
  "E. Europe Standard Time": "Europe/Chisinau",
  "Israel Standard Time": "Asia/Jerusalem",
  "Egypt Standard Time": "Africa/Cairo",
  "South Africa Standard Time": "Africa/Johannesburg",
  "Kaliningrad Standard Time": "Europe/Kaliningrad",
  "Turkey Standard Time": "Europe/Istanbul",
  "Belarus Standard Time": "Europe/Minsk",
  "Russian Standard Time": "Europe/Moscow",
  "Arab Standard Time": "Asia/Riyadh",
  "E. Africa Standard Time": "Africa/Nairobi",
  "Iran Standard Time": "Asia/Tehran",
  "Arabian Standard Time": "Asia/Dubai",
  "Azerbaijan Standard Time": "Asia/Baku",
  "Georgian Standard Time": "Asia/Tbilisi",
  "Caucasus Standard Time": "Asia/Yerevan",
  "Afghanistan Standard Time": "Asia/Kabul",
  "Ekaterinburg Standard Time": "Asia/Yekaterinburg",
  "Pakistan Standard Time": "Asia/Karachi",
  "West Asia Standard Time": "Asia/Tashkent",
  "India Standard Time": "Asia/Kolkata",
  "Nepal Standard Time": "Asia/Kathmandu",
  "Central Asia Standard Time": "Asia/Almaty",
  "Qyzylorda Standard Time": "Asia/Qyzylorda",
  "Bangladesh Standard Time": "Asia/Dhaka",
  "N. Central Asia Standard Time": "Asia/Novosibirsk",
  "SE Asia Standard Time": "Asia/Bangkok",
  "North Asia Standard Time": "Asia/Krasnoyarsk",
  "China Standard Time": "Asia/Shanghai",
  "Singapore Standard Time": "Asia/Singapore",
  "W. Australia Standard Time": "Australia/Perth",
  "Taipei Standard Time": "Asia/Taipei",
  "Tokyo Standard Time": "Asia/Tokyo",
  "Korea Standard Time": "Asia/Seoul",
  "Cen. Australia Standard Time": "Australia/Adelaide",
  "E. Australia Standard Time": "Australia/Brisbane",
  "AUS Eastern Standard Time": "Australia/Sydney",
  "New Zealand Standard Time": "Pacific/Auckland",
}

/** What a VTIMEZONE block says about its zone. */
export type VTimezone = {
  /** X-LIC-LOCATION (Lightning, Apple): an IANA name. */
  location: string | null
  /** TZOFFSETTO of its STANDARD and DAYLIGHT parts, in minutes ("+0100" → 60). */
  standard: number | null
  daylight: number | null
}

/** "+0100" / "-0530" → minutes. */
export function parseOffset(value: string): number | null {
  const m = /^([+-])(\d{2})(\d{2})(\d{2})?$/.exec(value.trim())
  if (!m) return null
  const minutes = Number(m[2]) * 60 + Number(m[3])
  return m[1] === "-" ? -minutes : minutes
}

const valid = (zone: string | null | undefined): zone is string => !!zone && isValidTimeZone(zone)

/** The zone's offsets in January and July of `year`, as a sorted pair. */
function offsets(zone: string, year: number) {
  return [offsetMinutes(new Date(Date.UTC(year, 0, 15)), zone), offsetMinutes(new Date(Date.UTC(year, 6, 15)), zone)].sort((a, b) => a - b)
}

/**
 * An IANA zone for `tzid`, or null (the caller then reads the time in the
 * owner's zone, as for a floating time). In order: an IANA name as is (also
 * at the end of a path), a Windows name, the VTIMEZONE's X-LIC-LOCATION, and
 * last a zone with the VTIMEZONE's offsets (the owner's first).
 */
export function resolveTzid(tzid: string, vtimezone: VTimezone | undefined, ownerZone: string, year = new Date().getUTCFullYear()): string | null {
  const name = tzid.trim()
  if (valid(name)) return name
  const tail = /([A-Za-z_]+(?:\/[A-Za-z0-9_+-]+){1,2})$/.exec(name)?.[1]
  if (tail && tail.includes("/") && valid(tail)) return tail
  const windows = WINDOWS[name]
  if (valid(windows)) return windows
  if (!vtimezone) return null
  if (valid(vtimezone.location)) return vtimezone.location
  if (vtimezone.standard === null) return null
  const wanted = [vtimezone.standard, vtimezone.daylight ?? vtimezone.standard].sort((a, b) => a - b)
  const candidates = [ownerZone, ...new Set(Object.values(WINDOWS))]
  return candidates.find((zone) => valid(zone) && offsets(zone, year).every((o, i) => o === wanted[i])) ?? null
}
