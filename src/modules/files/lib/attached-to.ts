// The "Attached to: …" line of a delete question. Client-safe and pure.

/**
 * "Tax 2025 · Payslips, Warranty · Dishwasher", each place once, the first
 * `max` named and the rest counted. Null when nothing uses the files.
 */
export function attachedToSummary(labels: string[], max = 3): string | null {
  const unique = [...new Set(labels)]
  if (!unique.length) return null
  if (unique.length <= max) return unique.join(", ")
  return `${unique.slice(0, max).join(", ")} and ${unique.length - max} more`
}
