// The Inbox Mini App's pure parts: the destination a right swipe picks, when a
// drag counts as a swipe, and which card comes next. Client-safe and
// unit-tested (triage.test.ts).

import type { InboxOutcome } from "@/modules/inbox/schema"

/** A long or multi-paragraph capture reads as a note rather than a to-do. */
const NOTE_CHARS = 280
const NOTE_LINES = 3

/**
 * The most likely destination, for the right swipe and the highlighted
 * button: a link when the item has one, an idea when it says so ("Idea: …",
 * "💡 …"), a note when it's long, otherwise a task (most captures are to-dos).
 * A guess only: every destination stays one tap away.
 */
export function likelyOutcome(item: { text: string; url: string | null }): InboxOutcome {
  const text = item.text.trim()
  if (item.url) return "link"
  if (/^(?:idea\b|💡)/iu.test(text)) return "idea"
  const lines = text.split("\n").filter((line) => line.trim()).length
  if (text.length > NOTE_CHARS || lines >= NOTE_LINES) return "note"
  return "task"
}

/** How far a card must travel to count: about a third of its width, never under 72px or over 140px. */
export function swipeThreshold(width: number): number {
  return Math.min(140, Math.max(72, width * 0.32))
}

/** "right" or "left" once a released drag went past the threshold, else null (the card springs back). */
export function swipeVerdict(dx: number, width: number): "left" | "right" | null {
  const threshold = swipeThreshold(width)
  if (dx >= threshold) return "right"
  if (dx <= -threshold) return "left"
  return null
}

/**
 * The card to show after `currentId` leaves the queue: the next one, or the
 * one before when it was the last; null when nothing is left.
 */
export function nextAfter(ids: readonly string[], currentId: string): string | null {
  const at = ids.indexOf(currentId)
  if (at === -1) return ids[0] ?? null
  return ids[at + 1] ?? ids[at - 1] ?? null
}

/** Skip: the next card, wrapping round to the first; null when there is no other. */
export function skipFrom(ids: readonly string[], currentId: string): string | null {
  if (ids.length < 2) return null
  const at = ids.indexOf(currentId)
  return ids[(at + 1) % ids.length] ?? null
}
