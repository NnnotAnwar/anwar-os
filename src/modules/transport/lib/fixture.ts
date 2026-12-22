// Made-up Golemio answers for development without a key (GOLEMIO_FIXTURE=1,
// never in production: lib/config.ts). Shaped like the real JSON so the
// parsers run as they would on Golemio's. The stops are named after real ones
// but the ids, lines and times are invented; departures repeat on a fixed
// headway from the current minute, with a few delays.

type FixtureLine = { line: string; type: number; headsign: string; every: number; offset: number; night?: boolean; airCon?: boolean | null }
type FixturePlatform = { id: string; name: string; code: string; zone: string; lines: FixtureLine[] }

const platforms: FixturePlatform[] = [
  {
    id: "U360Z1P",
    name: "Malostranská",
    code: "A",
    zone: "P",
    lines: [
      { line: "22", type: 0, headsign: "Bílá Hora", every: 8, offset: 3, airCon: true },
      { line: "12", type: 0, headsign: "Sídliště Barrandov", every: 10, offset: 6, airCon: false },
      { line: "20", type: 0, headsign: "Sídliště Barrandov", every: 10, offset: 1, airCon: null },
    ],
  },
  {
    id: "U360Z2P",
    name: "Malostranská",
    code: "B",
    zone: "P",
    lines: [
      { line: "22", type: 0, headsign: "Nádraží Hostivař", every: 8, offset: 5, airCon: true },
      { line: "12", type: 0, headsign: "Lehovec", every: 10, offset: 2 },
      { line: "97", type: 0, headsign: "Lehovec", every: 30, offset: 14, night: true },
    ],
  },
  {
    id: "U360Z101P",
    name: "Malostranská",
    code: "1",
    zone: "P",
    lines: [{ line: "A", type: 1, headsign: "Depo Hostivař", every: 4, offset: 1 }],
  },
  {
    id: "U360Z102P",
    name: "Malostranská",
    code: "2",
    zone: "P",
    lines: [{ line: "A", type: 1, headsign: "Nemocnice Motol", every: 4, offset: 3 }],
  },
  {
    id: "U1040Z101P",
    name: "Anděl",
    code: "1",
    zone: "P",
    lines: [{ line: "B", type: 1, headsign: "Černý Most", every: 5, offset: 2 }],
  },
  {
    id: "U1040Z102P",
    name: "Anděl",
    code: "2",
    zone: "P",
    lines: [{ line: "B", type: 1, headsign: "Zličín", every: 5, offset: 4 }],
  },
  {
    id: "U1040Z5P",
    name: "Anděl",
    code: "E",
    zone: "P",
    lines: [
      { line: "137", type: 3, headsign: "Českomoravská", every: 12, offset: 7, airCon: true },
      { line: "58", type: 11, headsign: "Palmovka", every: 15, offset: 9 },
    ],
  },
  {
    id: "U19Z1P",
    name: "Bílá Hora",
    code: "A",
    zone: "P",
    lines: [{ line: "22", type: 0, headsign: "Nádraží Hostivař", every: 8, offset: 0, airCon: true }],
  },
  {
    id: "U19Z2P",
    name: "Bílá Hora",
    code: "B",
    zone: "P",
    lines: [{ line: "180", type: 3, headsign: "Sídliště Řepy", every: 15, offset: 4 }],
  },
  {
    id: "U2861Z1P",
    name: "Nádraží",
    code: "",
    zone: "2",
    lines: [{ line: "S7", type: 2, headsign: "Praha hl.n.", every: 30, offset: 12 }],
  },
  {
    id: "U2862Z1P",
    name: "Nádraží",
    code: "",
    zone: "3",
    lines: [{ line: "405", type: 3, headsign: "Zličín", every: 20, offset: 8 }],
  },
]

export const FIXTURE_NOTICE = "Line 12 runs every 10 minutes during track works (made-up notice)."

/** GET /v2/gtfs/stops: every fixture platform (one page). */
export function fixtureStops() {
  return {
    type: "FeatureCollection",
    features: platforms.map((p) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [14.4, 50.08] },
      properties: { stop_id: p.id, stop_name: p.name, platform_code: p.code, zone_id: p.zone, location_type: 0, wheelchair_boarding: 1 },
    })),
  }
}

/** A small stable number from a string, for made-up delays. */
function hash(text: string): number {
  let h = 0
  for (const ch of text) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return h
}

/** GET /v2/pid/departureboards for `ids`, `minutesAfter` ahead of `now`. */
export function fixtureBoard(ids: readonly string[], now: Date, { minutesAfter = 120, limit = 20 }: { minutesAfter?: number; limit?: number } = {}) {
  const nowMinute = Math.floor(now.getTime() / 60_000)
  const departures: Record<string, unknown>[] = []
  for (const p of platforms.filter((x) => ids.includes(x.id))) {
    for (const l of p.lines) {
      const first = Math.ceil((nowMinute - 1 - l.offset) / l.every) * l.every + l.offset
      for (let minute = first; minute <= nowMinute + minutesAfter; minute += l.every) {
        const trip = `${l.line}_${p.id}_${minute}`
        const h = hash(trip)
        const live = l.type !== 2 && h % 5 !== 0
        const delay = live ? (h % 7 === 0 ? 3 : (h % 4) - 1) : 0
        const scheduled = new Date(minute * 60_000)
        const predicted = new Date((minute + delay) * 60_000 + (h % 50) * 1000)
        departures.push({
          departure_timestamp: { scheduled: scheduled.toISOString(), predicted: predicted.toISOString(), minutes: "?" },
          arrival_timestamp: { scheduled: scheduled.toISOString(), predicted: predicted.toISOString() },
          delay: live ? { is_available: true, minutes: delay, seconds: delay * 60 } : { is_available: false, minutes: null, seconds: null },
          route: { short_name: l.line, type: l.type, is_night: l.night ?? false, is_regional: p.zone !== "P", is_substitute_transport: false },
          stop: { id: p.id, platform_code: p.code || null },
          trip: {
            headsign: l.headsign,
            id: trip,
            is_canceled: false,
            is_at_stop: false,
            is_wheelchair_accessible: h % 6 !== 0,
            is_air_conditioned: l.airCon ?? null,
          },
        })
      }
    }
  }
  departures.sort((a, b) => String((a.departure_timestamp as { predicted: string }).predicted).localeCompare(String((b.departure_timestamp as { predicted: string }).predicted)))
  const notice = ids.some((id) => id.startsWith("U360Z")) ? [{ text: "Výluka linky 12.", text_en: FIXTURE_NOTICE, display_type: "general", related_stops: [] }] : []
  return { stops: [], departures: departures.slice(0, limit), infotexts: notice }
}
