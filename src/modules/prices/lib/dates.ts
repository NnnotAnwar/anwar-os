// Times on the watch pages: "22 Dec 2026", "22 Dec", "3 h ago", "in 5 h".
// Pure; client-safe. Days are shown in the viewer's zone (passed in).

export function formatDay(iso: string, timeZone = "UTC", withYear = true) {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", ...(withYear ? { year: "numeric" } : {}), timeZone }).format(new Date(iso))
}

/** "22 Dec, 14:05" in the viewer's zone: the same on the server and in the browser. */
export function formatDateTime(iso: string, timeZone = "UTC") {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(new Date(iso))
}

/** "just now", "12 min ago", "3 h ago", "2 days ago"; "in 5 h" for the future. */
export function relativeTime(iso: string, now: number) {
  const minutes = Math.round((new Date(iso).getTime() - now) / 60_000)
  const abs = Math.abs(minutes)
  const text = abs < 1 ? null : abs < 60 ? `${abs} min` : abs < 48 * 60 ? `${Math.round(abs / 60)} h` : `${Math.round(abs / 1440)} days`
  if (!text) return "just now"
  return minutes < 0 ? `${text} ago` : `in ${text}`
}
