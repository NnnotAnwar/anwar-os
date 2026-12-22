// Reading someone else's calendar (an ICS feed the owner subscribed to:
// Shiftella's shifts, a university timetable, a Google calendar) into the
// calendar's own event shape. Pure; the fetching and storing live in
// subscriptions.ts. RFC 5545, the parts calendar feeds actually use:
//
//   - lines unfolded, TEXT values unescaped;
//   - DTSTART/DTEND as UTC (…Z), with TZID (a wall-clock time in that zone;
//     a Windows or other non-IANA TZID through its VTIMEZONE, ics-zones.ts),
//     floating (no zone: read in the owner's zone) or VALUE=DATE (all day);
//     DURATION when there's no DTEND;
//   - RRULE kept when the calendar's own recurrence subset understands it
//     (recurrence.ts), otherwise the event is imported as its first instance;
//   - a series with EXDATEs or changed single instances (RECURRENCE-ID) is
//     written out as single events around `now` (expandSeries), since the
//     calendar's own events can't hold exceptions; without `now` (an email
//     invite) those instances are skipped and the master stands in;
//   - cancelled events are skipped.

import { parseOffset, resolveTzid, type VTimezone } from "./ics-zones"
import { expandEvent, formatRRule, parseRRule } from "./recurrence"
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

export type ParsedCalendar = {
  name: string | null
  events: ParsedEvent[]
  skipped: number
  /** Series written out around `now`: the result changes as time goes on, even when the feed doesn't. */
  windowed: number
}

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

/** A series with exceptions is written out from this long ago… */
export const SERIES_PAST_DAYS = 90
/** …to this far ahead (feeds sync every 15 minutes, so the window moves along). */
export const SERIES_AHEAD_DAYS = 400

/**
 * The events of an ICS document. `ownerZone` reads floating times and is the
 * zone non-TZID recurring events repeat in. At most `limit` events. With
 * `now`, a series with EXDATEs or changed instances becomes its instances
 * around `now`, exceptions applied.
 */
export function parseIcs(text: string, ownerZone: string, limit = 5000, now: Date | null = null): ParsedCalendar {
  const lines = unfold(text)
  let name: string | null = null
  const components: Property[][] = []
  let current: Property[] | null = null
  let depth = 0 // nested components inside a VEVENT (VALARM)
  // VTIMEZONE blocks, by TZID: what a non-IANA TZID means (ics-zones.ts).
  const vtimezones = new Map<string, VTimezone>()
  let zone: (VTimezone & { tzid: string | null }) | null = null
  let zonePart: "standard" | "daylight" | null = null

  for (const line of lines) {
    const prop = parseProperty(line)
    if (!prop) continue
    const value = prop.value.trim().toUpperCase()
    if (prop.name === "BEGIN") {
      if (value === "VEVENT" && !current && !zone) current = []
      else if (current) depth++
      else if (value === "VTIMEZONE") zone = { tzid: null, location: null, standard: null, daylight: null }
      else if (zone && (value === "STANDARD" || value === "DAYLIGHT")) zonePart = value === "STANDARD" ? "standard" : "daylight"
      continue
    }
    if (prop.name === "END") {
      if (current && depth > 0) depth--
      else if (current && value === "VEVENT") {
        components.push(current)
        current = null
      } else if (zone && value === "VTIMEZONE") {
        if (zone.tzid) vtimezones.set(zone.tzid, zone)
        zone = null
      } else if (zone) zonePart = null
      continue
    }
    if (current) {
      if (depth === 0) current.push(prop)
    } else if (zone) {
      if (prop.name === "TZID") zone.tzid = prop.value.trim()
      else if (prop.name === "X-LIC-LOCATION") zone.location = prop.value.trim()
      else if (prop.name === "TZOFFSETTO" && zonePart) zone[zonePart] = parseOffset(prop.value)
    } else if (prop.name === "X-WR-CALNAME" && !name) name = clip(unescapeText(prop.value).trim(), 80) || null
  }

  // A TZID Intl doesn't know (Outlook's "W. Europe Standard Time"…) becomes one it does.
  const resolved = new Map<string, string | null>()
  for (const props of components) {
    for (const prop of props) {
      const tzid = prop.params.TZID
      if (!tzid || isValidTimeZone(tzid)) continue
      if (!resolved.has(tzid)) resolved.set(tzid, resolveTzid(tzid, vtimezones.get(tzid), ownerZone, (now ?? new Date()).getUTCFullYear()))
      const iana = resolved.get(tzid)
      if (iana) prop.params.TZID = iana
    }
  }

  // Changed single instances, by their series' UID and the start they replace.
  const changed = new Map<string, Map<number, Property[]>>()
  const masters: Property[][] = []
  let skipped = 0
  for (const props of components) {
    const recurrenceId = props.find((p) => p.name === "RECURRENCE-ID")
    if (!recurrenceId) {
      masters.push(props)
      continue
    }
    const uid = props.find((p) => p.name === "UID")?.value.trim()
    const at = parseMoment(recurrenceId, ownerZone)?.at.getTime()
    if (!now || !uid || at === undefined) {
      skipped++ // without a window to write the series out in, the master stands in for it
      continue
    }
    if (!changed.has(uid)) changed.set(uid, new Map())
    changed.get(uid)!.set(at, props)
  }

  const events: ParsedEvent[] = []
  let windowed = 0
  const add = (event: ParsedEvent) => {
    if (events.length < limit) events.push(event)
    else skipped++
  }
  for (const props of masters) {
    const event = toEvent(props, ownerZone)
    if (!event) {
      skipped++
      continue
    }
    const instances = changed.get(event.uid)
    changed.delete(event.uid)
    const excluded = exdates(props, ownerZone)
    if (now && event.rrule && (excluded.size || instances?.size)) {
      const series = expandSeries(event, excluded, instances ?? new Map(), ownerZone, now)
      windowed++
      series.events.forEach(add)
      skipped += series.skipped
    } else {
      add(event)
      skipped += instances?.size ?? 0
    }
  }
  // Changed instances whose series isn't in the feed (or doesn't repeat).
  for (const instances of changed.values()) skipped += instances.size
  return { name, events, skipped, windowed }
}

/** Every EXDATE instant (several per line, several lines). */
function exdates(props: Property[], ownerZone: string): Set<number> {
  const out = new Set<number>()
  for (const prop of props) {
    if (prop.name !== "EXDATE") continue
    for (const value of prop.value.split(",")) {
      const at = parseMoment({ ...prop, value }, ownerZone)?.at.getTime()
      if (at !== undefined) out.add(at)
    }
  }
  return out
}

/**
 * A repeating event with exceptions as single events from SERIES_PAST_DAYS
 * before `now` to SERIES_AHEAD_DAYS after it: EXDATEs left out, changed
 * instances (RECURRENCE-ID) in their own times and words, cancelled ones gone.
 * Each keeps a stable UID (the series' and the start it replaces), so a sync
 * updates rather than duplicates them.
 */
function expandSeries(
  master: ParsedEvent,
  excluded: Set<number>,
  instances: Map<number, Property[]>,
  ownerZone: string,
  now: Date,
): { events: ParsedEvent[]; skipped: number } {
  const from = new Date(now.getTime() - SERIES_PAST_DAYS * DAY_MS)
  const to = new Date(now.getTime() + SERIES_AHEAD_DAYS * DAY_MS)
  const uidAt = (at: number) => clip(`${master.uid}/${new Date(at).toISOString()}`, 300)
  const events: ParsedEvent[] = []
  let skipped = 0
  const changedInstance = (at: number, props: Property[]) => {
    const event = toEvent(props, ownerZone) // null when cancelled (or broken): the instance is gone
    if (event) events.push({ ...event, uid: uidAt(at), rrule: null })
  }
  for (const { start, end } of expandEvent(master, from, to)) {
    const at = start.getTime()
    const props = instances.get(at)
    if (props) {
      instances.delete(at)
      changedInstance(at, props)
    } else if (!excluded.has(at)) events.push({ ...master, uid: uidAt(at), start, end, rrule: null })
  }
  // A changed instance whose original start is outside the window (or not on the rule) still counts when it lands inside it.
  for (const [at, props] of instances) {
    const event = toEvent(props, ownerZone)
    if (event && event.end >= from && event.start < to) changedInstance(at, props)
    else skipped++
  }
  return { events, skipped }
}

function toEvent(props: Property[], ownerZone: string): ParsedEvent | null {
  const get = (n: string) => props.find((p) => p.name === n)
  const uid = get("UID")?.value.trim()
  const startProp = get("DTSTART")
  if (!uid || !startProp) return null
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
