import { z } from "zod"

// Finding a stop by name. Golemio's stop list (GET /v2/gtfs/stops) only
// matches exact names, so the server loads the whole PID list once a day
// (client.ts) and searches it here: accents and case don't matter, and the
// platforms of one stop come back together. Pure.

/** One platform (a GTFS stop): "U458Z101P", platform code "A". */
export type Platform = { id: string; code: string }

/**
 * A stop as people mean it: every platform with the same name in one ASW
 * node (the number inside "U458Z101P"). Namesakes in other towns are other
 * nodes, told apart by their fare zone.
 */
export type StopGroup = {
  /** "Malostranská". */
  name: string
  /** ASW node; null for the odd id without one (then the name alone groups). */
  node: number | null
  /** "P" (Prague), "B", "1"…: PID fare zones, comma separated. */
  zone: string
  platforms: Platform[]
}

const featureSchema = z.object({
  properties: z.object({
    stop_id: z.string(),
    stop_name: z.string(),
    platform_code: z.string().nullish(),
    zone_id: z.string().nullish(),
    location_type: z.number().nullish(),
  }),
})

const collectionSchema = z.object({ features: z.array(z.unknown()) })

/** The ASW node in a PID GTFS id: U458Z101P → 458. */
export function nodeOf(stopId: string): number | null {
  const match = /^U(\d+)Z/.exec(stopId)
  return match ? Number(match[1]) : null
}

/** Ids of stops that only start to exist later carry a date ("U476Z51P_210401"): left out. */
const CURRENT_ID = /^[A-Za-z0-9]+$/

/** Raw features of one page of /v2/gtfs/stops → the platforms in it. */
export function parseStopsPage(json: unknown): { id: string; name: string; code: string; zone: string }[] {
  const page = collectionSchema.parse(json)
  const out: { id: string; name: string; code: string; zone: string }[] = []
  for (const raw of page.features) {
    const f = featureSchema.safeParse(raw)
    if (!f.success) continue
    const p = f.data.properties
    if ((p.location_type ?? 0) !== 0 || !CURRENT_ID.test(p.stop_id) || !p.stop_name.trim()) continue
    out.push({ id: p.stop_id, name: p.stop_name.trim(), code: p.platform_code?.trim() ?? "", zone: p.zone_id?.trim() ?? "" })
  }
  return out
}

/** Platforms → stops (name + node), platforms in code order. */
export function groupStops(platforms: readonly { id: string; name: string; code: string; zone: string }[]): StopGroup[] {
  const groups = new Map<string, StopGroup>()
  for (const p of platforms) {
    const node = nodeOf(p.id)
    const key = `${p.name}\u0000${node ?? ""}`
    let group = groups.get(key)
    if (!group) {
      group = { name: p.name, node, zone: p.zone, platforms: [] }
      groups.set(key, group)
    }
    if (!group.platforms.some((x) => x.id === p.id)) group.platforms.push({ id: p.id, code: p.code })
  }
  for (const g of groups.values()) g.platforms.sort((a, b) => a.code.localeCompare(b.code, "cs", { numeric: true }) || a.id.localeCompare(b.id))
  return [...groups.values()]
}

/** Lower case without accents: "Bílá Hora" → "bila hora". */
export function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
}

/** Prague first, then by zone, so "Nádraží" in town comes before its namesakes. */
const inPrague = (g: StopGroup) => g.zone.split(",").includes("P")

/**
 * Stops matching `query`, best first: the exact name, then names starting
 * with it, then a word starting with it, then anywhere. Prague before the
 * region, more platforms (a bigger stop) before fewer.
 */
export function searchStops(groups: readonly StopGroup[], query: string, limit = 8): StopGroup[] {
  const q = fold(query)
  if (q.length < 2) return []
  const scored: { g: StopGroup; score: number }[] = []
  for (const g of groups) {
    const name = fold(g.name)
    let score: number
    if (name === q) score = 0
    else if (name.startsWith(q)) score = 1
    else if (name.split(/[\s,.\-–/]+/).some((w) => w.startsWith(q))) score = 2
    else if (name.includes(q)) score = 3
    else continue
    scored.push({ g, score })
  }
  scored.sort(
    (a, b) =>
      a.score - b.score ||
      Number(inPrague(b.g)) - Number(inPrague(a.g)) ||
      a.g.name.length - b.g.name.length ||
      b.g.platforms.length - a.g.platforms.length ||
      a.g.name.localeCompare(b.g.name, "cs"),
  )
  return scored.slice(0, limit).map((s) => s.g)
}

/** "Prague" or "Zone 2", to tell namesakes apart. */
export function zoneLabel(zone: string): string {
  const zones = zone.split(",").map((z) => z.trim()).filter(Boolean)
  if (zones.includes("P")) return "Prague"
  if (zones.length === 0) return ""
  return `Zone ${zones.join(", ")}`
}

/** "Platforms A, B" / "Platform 1" / "" for a single platform without a code. */
export function platformsLabel(codes: readonly string[]): string {
  const named = codes.filter(Boolean)
  if (named.length === 0) return ""
  return `${named.length === 1 ? "Platform" : "Platforms"} ${named.join(", ")}`
}
