import { z } from "zod"

// Shiftella's anonymous app opens, read from its `usage-export` function: rows
// already grouped by day, platform, version, system, country and signed-in, so
// `devices` is how many devices opened the app that day in that group. There is
// no device id here and never will be. The math follows Shiftella's own
// usageLogic.ts, weighted by `devices`.

export const SHIFTELLA_PLATFORMS = ["android", "ios", "web"] as const
export type ShiftellaPlatform = (typeof SHIFTELLA_PLATFORMS)[number]

export const SHIFTELLA_SPANS = [7, 14, 30, 90] as const
export type ShiftellaSpan = (typeof SHIFTELLA_SPANS)[number]

export const platformLabels: Record<ShiftellaPlatform, string> = { android: "Android", ios: "iOS", web: "Web" }

/** Shiftella counts days in Prague, where its users are. */
export const SHIFTELLA_ZONE = "Europe/Prague"

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const row = z.object({
  day,
  platform: z.enum(SHIFTELLA_PLATFORMS),
  app_version: z.string().max(40).nullable(),
  os: z.string().max(60).nullable(),
  country: z.string().max(8).nullable(),
  signed_in: z.boolean(),
  devices: z.number().int().nonnegative(),
  opens: z.number().int().nonnegative(),
})
const exportSchema = z.object({ rows: z.array(row) })

export type ShiftellaRow = z.infer<typeof row>

/** The export's rows, or an error when the answer isn't the agreed shape. */
export function parseExport(json: unknown): ShiftellaRow[] {
  return exportSchema.parse(json).rows
}

export function parseSpan(value: unknown): ShiftellaSpan {
  const n = Number(value)
  return (SHIFTELLA_SPANS as readonly number[]).includes(n) ? (n as ShiftellaSpan) : 14
}

/** YYYY-MM-DD, `n` days before `today` (also YYYY-MM-DD). */
export function daysBefore(today: string, n: number): string {
  const d = new Date(`${today}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - n)
  return d.toISOString().slice(0, 10)
}

/** "iPhone OS 18" / "CPU OS 18" (iPad) → "iOS 18"; "Mac OS X 10" → "macOS"; "Windows NT 10.0" → "Windows". */
export function systemLabel(os: string | null): string | null {
  if (!os) return null
  const ios = /^(?:iPhone|CPU) OS (\d+)/.exec(os)
  if (ios) return `iOS ${ios[1]}`
  if (os.startsWith("Mac OS X")) return "macOS"
  if (os.startsWith("Windows NT")) return "Windows"
  return os
}

export type ShiftellaDay = { day: string; devices: number; opens: number; byPlatform: Record<ShiftellaPlatform, number> }
export type ShiftellaCount = { key: string; devices: number }

export type ShiftellaSummary = {
  /** Every day of the period, oldest first; days without opens have zeros. */
  days: ShiftellaDay[]
  today: ShiftellaDay
  /** Device-days: a device counts once per day (and per platform). */
  deviceDays: number
  opens: number
  avgPerDay: number
  /** Opens per device-day. */
  opensPerDevice: number
  /** Share of device-days that were signed in, 0–1. */
  signedInShare: number
  countries: ShiftellaCount[]
  /** App versions on Android and iOS, newest first; the web app has none. */
  versions: ShiftellaCount[]
  systems: ShiftellaCount[]
}

const noPlatforms = (): Record<ShiftellaPlatform, number> => ({ android: 0, ios: 0, web: 0 })

function countBy(rows: ShiftellaRow[], key: (r: ShiftellaRow) => string | null): ShiftellaCount[] {
  const m = new Map<string, number>()
  for (const r of rows) {
    const k = key(r) ?? ""
    m.set(k, (m.get(k) ?? 0) + r.devices)
  }
  return [...m.entries()]
    .map(([key, devices]) => ({ key, devices }))
    .sort((a, b) => b.devices - a.devices || a.key.localeCompare(b.key))
}

/** Higher version first: "1.16.0" before "1.9.2". */
const byVersionDesc = (a: ShiftellaCount, b: ShiftellaCount) => b.key.localeCompare(a.key, undefined, { numeric: true })

export function summarize(rows: ShiftellaRow[], today: string, span: number): ShiftellaSummary {
  const from = daysBefore(today, span - 1)
  const inPeriod = rows.filter((r) => r.day >= from && r.day <= today)

  const byDay = new Map<string, ShiftellaDay>()
  for (let i = span - 1; i >= 0; i--) {
    const d = daysBefore(today, i)
    byDay.set(d, { day: d, devices: 0, opens: 0, byPlatform: noPlatforms() })
  }
  for (const r of inPeriod) {
    const d = byDay.get(r.day)
    if (!d) continue
    d.devices += r.devices
    d.opens += r.opens
    d.byPlatform[r.platform] += r.devices
  }

  const deviceDays = inPeriod.reduce((s, r) => s + r.devices, 0)
  const opens = inPeriod.reduce((s, r) => s + r.opens, 0)
  const signedIn = inPeriod.reduce((s, r) => s + (r.signed_in ? r.devices : 0), 0)

  return {
    days: [...byDay.values()],
    today: byDay.get(today)!,
    deviceDays,
    opens,
    avgPerDay: span > 0 ? deviceDays / span : 0,
    opensPerDevice: deviceDays > 0 ? opens / deviceDays : 0,
    signedInShare: deviceDays > 0 ? signedIn / deviceDays : 0,
    countries: countBy(inPeriod, (r) => r.country),
    versions: countBy(inPeriod, (r) => (r.platform === "web" ? null : r.app_version))
      .filter((c) => c.key)
      .sort(byVersionDesc),
    systems: countBy(inPeriod, (r) => systemLabel(r.os)),
  }
}

/** Android 3 · Web 1: platforms in a fixed order, zeros left out. */
export function platformParts(by: Record<ShiftellaPlatform, number>) {
  return SHIFTELLA_PLATFORMS.filter((p) => by[p] > 0).map((p) => ({ platform: p, devices: by[p] }))
}
