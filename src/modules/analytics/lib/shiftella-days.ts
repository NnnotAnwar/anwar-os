// Shiftella's days, apart from shiftella.ts so the browser doesn't get its zod schemas too.

/** Shiftella counts days in Prague, where its users are. */
export const SHIFTELLA_ZONE = "Europe/Prague"

/** YYYY-MM-DD, `n` days before `today` (also YYYY-MM-DD). */
export function daysBefore(today: string, n: number): string {
  const d = new Date(`${today}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - n)
  return d.toISOString().slice(0, 10)
}
