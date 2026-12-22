import { parseAmount } from "@/modules/budget/lib/money"

/**
 * A goal's number as people type it, read the way Budget reads amounts:
 * "12,5" and "12.5" are twelve and a half, "1 000" and "1 000,50" are grouped.
 * Null for anything else, or a negative.
 */
export function parseGoalNumber(text: string): number | null {
  const parsed = parseAmount(text)
  if (!parsed || parsed.sign === "-") return null
  return parsed.minor / 100
}
