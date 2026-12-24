import type { CSSProperties } from "react"

/** Digits, and the runs of anything else between them. */
const PARTS = /\d|\D+/g

/**
 * A key figure whose digits roll to their new value, like a counter. They move
 * only when the value changes on screen, never on load. The text itself is in
 * the page once, for screen readers, search and copying; what is drawn comes
 * from CSS (`roll-*` in globals.css), so it takes the space the plain text
 * would, and wraps where the text around it may.
 */
export function Rolling({ value }: { value: string }) {
  const parts = value.match(PARTS) ?? []
  return (
    <span className="relative">
      <span className="sr-only">{value}</span>
      <span aria-hidden>
        {parts.map((part, i) => {
          // Counted from the end: 980 → 1,020 keeps its units, tens and hundreds.
          const place = parts.length - 1 - i
          return /\d/.test(part) ? (
            <span key={place} className="roll-digit" style={{ "--d": part, "--i": Math.min(place, 6) } as CSSProperties} />
          ) : (
            <span key={place} className="roll-text" data-text={part} />
          )
        })}
      </span>
    </span>
  )
}
