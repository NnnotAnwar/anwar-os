// Reading someone else's calendar (an ICS feed the owner subscribed to:
// Shiftella's shifts, a university timetable, a Google calendar) into the
// calendar's own event shape. Pure; the fetching and storing live in
// subscriptions.ts. RFC 5545, the parts calendar feeds actually use:
//
//   - lines unfolded, TEXT values unescaped;
//   - DTSTART/DTEND as UTC (…Z), with TZID (a wall-clock time in that zone),
//     floating (no zone: read in the owner's zone) or VALUE=DATE (all day);
//     DURATION when there's no DTEND;
//   - RRULE kept when the calendar's own recurrence subset understands it
//     (recurrence.ts), otherwise the event is imported as its first instance;
//   - cancelled events and moved single instances (RECURRENCE-ID) are skipped.

import { formatRRule, parseRRule } from "./recurrence"
import { isValidTimeZone, zonedToUtc } from "./zoned"

export type ParsedEvent = {
  uid: string
  title: string
  notes: string
  location: string
  start: Date
  end: Date
  allDay: boolean
  /** The zone a recurring timed event repeats in (its TZID), else the owner's. */
  timezone: string
  rrule: string | null
}

export type ParsedCalendar = { name: string | null; events: ParsedEvent[]; skipped: number }

type Property = { name: string; params: Record<string, string>; value: string }

const DAY_MS = 86_400_000

/** Content lines with folding undone (a line starting with a space or tab continues the previous one). */
export function unfold(text: string): string[] {
  const out: string[] = []
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    if ((raw.startsWith(" ") || raw.startsWith("\t")) && out.length) out[out.length - 1] += raw.slice(1)
    else if (raw.length) out.push(raw)
  }
  return out
}

/** NAME;PARAM=VALUE;PARAM="quoted":value */
export function parseProperty(line: string): Property | null {
  let i = 0
  let inQuotes = false
  for (; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') inQuotes = !inQuotes
    else if (ch === ":" && !inQuotes) break
  }
  if (i >= line.length) return null
  const head = line.slice(0, i)
  const value = line.slice(i + 1)
  const [name, ...rawParams] = head.split(";")
  const params: Record<string, string> = {}
  for (const p of rawParams) {
    const eq = p.indexOf("=")
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, "")
  }
  return { name: name!.toUpperCase(), params, value }
}

/** TEXT value unescaping (RFC 5545 §3.3.11). */
export function unescapeText(value: string): string {
  return value.replace(/\\([\\;,nN])/g, (_, c: string) => (c === "n" || c === "N" ? "\n" : c))
}

type Moment = { at: Date; allDay: boolean; zone: string | null }

/** A DATE or DATE-TIME value as an instant. All-day dates are UTC midnights (the calendar's convention). */
export function parseMoment(prop: Property, ownerZone: string): Moment | null {
  const v = prop.value.trim()
  const date = /^(\d{4})(\d{2})(\d{2})$/.exec(v)
  if (date || prop.params.VALUE === "DATE") {
    const m = date ?? /^(\d{4})(\d{2})(\d{2})/.exec(v)
    if (!m) return null
    return { at: new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!)), allDay: true, zone: null }
  }
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(v)
  if (!m) return null
  const [y, mo, d, h, mi, s] = m.slice(1, 7).map(Number) as [number, number, number, number, number, number]
  if (m[7] === "Z") return { at: new Date(Date.UTC(y, mo - 1, d, h, mi, s)), allDay: false, zone: null }
  const tzid = prop.params.TZID
  const zone = tzid && isValidTimeZone(tzid) ? tzid : ownerZone
  return { at: zonedToUtc({ year: y, month: mo, day: d, hour: h, minute: mi }, zone), allDay: false, zone }
}

/** ISO 8601 duration as milliseconds ("PT1H30M", "P1D", "-PT15M"). */
export function parseDuration(value: string): number | null {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value.trim())
  if (!m) return null
  const [, sign, w, d, h, mi, s] = m
  const ms = (+(w ?? 0) * 7 + +(d ?? 0)) * DAY_MS + (+(h ?? 0) * 3600 + +(mi ?? 0) * 60 + +(s ?? 0)) * 1000
  return sign === "-" ? -ms : ms
}

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s)

/**
 * The events of an ICS document. `ownerZone` reads floating times and is the
 * zone non-TZID recurring events repeat in. At most `limit` events.
 */
export function parseIcs(text: string, ownerZone: string, limit = 5000): ParsedCalendar {
  const lines = unfold(text)
  let name: string | null = null
  const events: ParsedEvent[] = []
  let skipped = 0
  let current: Property[] | null = null
  let depth = 0 // nested components inside a VEVENT (VALARM)

  for (const line of lines) {
    const prop = parseProperty(line)
    if (!prop) continue
    if (prop.name === "BEGIN") {
      if (prop.value.toUpperCase() === "VEVENT" && !current) current = []
      else if (current) depth++
      continue
    }
    if (prop.name === "END") {
      if (current && depth > 0) depth--
      else if (current && prop.value.toUpperCase() === "VEVENT") {
        const event = toEvent(current, ownerZone)
        if (event && events.length < limit) events.push(event)
        else skipped++
        current = null
      }
      continue
    }
    if (current) {
      if (depth === 0) current.push(prop)
    } else if (prop.name === "X-WR-CALNAME" && !name) name = clip(unescapeText(prop.value).trim(), 80) || null
  }
  return { name, events, skipped }
}

function toEvent(props: Property[], ownerZone: string): ParsedEvent | null {
  const get = (n: string) => props.find((p) => p.name === n)
  const uid = get("UID")?.value.trim()
  const startProp = get("DTSTART")
  if (!uid || !startProp) return null
  if (get("RECURRENCE-ID")) return null // a moved instance: the master event stands in for it
  if (get("STATUS")?.value.trim().toUpperCase() === "CANCELLED") return null
  const start = parseMoment(startProp, ownerZone)
  if (!start) return null

  let end: Date | null = null
  const endProp = get("DTEND")
  if (endProp) end = parseMoment(endProp, ownerZone)?.at ?? null
  else {
    const duration = get("DURATION")
    const ms = duration ? parseDuration(duration.value) : null
    if (ms !== null) end = new Date(start.at.getTime() + ms)
  }
  // No end: a timed event is a moment, an all-day one lasts its day.
  if (!end || end < start.at) end = new Date(start.at.getTime() + (start.allDay ? DAY_MS : 0))
  if (start.allDay && end.getTime() === start.at.getTime()) end = new Date(start.at.getTime() + DAY_MS)

  // Kept in the calendar's own form when its subset understands it (formatRRule writes it back canonically).
  const rule = parseRRule(get("RRULE")?.value.trim() ?? null)
  const rrule = rule ? formatRRule(rule, start.allDay) : null
  const title = clip(unescapeText(get("SUMMARY")?.value ?? "").trim(), 200) || "Busy"
  return {
    uid: clip(uid, 300),
    title,
    notes: clip(unescapeText(get("DESCRIPTION")?.value ?? "").trim(), 10_000),
    location: clip(unescapeText(get("LOCATION")?.value ?? "").trim(), 300),
    start: start.at,
    end,
    allDay: start.allDay,
    timezone: start.zone ?? ownerZone,
    rrule,
  }
}
