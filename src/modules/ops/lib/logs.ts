import type { LogLine } from "../schema"

/**
 * The lines of the agent's GET /services/<name>/logs answer, or null when the
 * answer isn't one (an older or newer agent, a proxy page). The log sheet
 * renders these straight away: an answer without `lines` used to crash the
 * whole Ops page into its error screen.
 */
export function readLogLines(data: unknown): LogLine[] | null {
  const lines = (data as { lines?: unknown } | null)?.lines
  if (!Array.isArray(lines)) return null
  return lines.flatMap((l): LogLine[] => {
    const line = l as Partial<LogLine> | null
    if (typeof line?.text !== "string") return []
    return [{ ts: typeof line.ts === "string" ? line.ts : "", stream: line.stream === "stderr" ? "stderr" : "stdout", text: line.text }]
  })
}
