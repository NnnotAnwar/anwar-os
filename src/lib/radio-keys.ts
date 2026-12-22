// Arrow keys in the app's segmented controls and star ratings: <button
// role="radio"> inside role="radiogroup". The ARIA radio group pattern moves
// the choice with the arrows (wrapping around), Home and End; buttons don't do
// that on their own. src/components/radio-group-keys.tsx applies it page-wide.

/** The radio a key moves to from `index` among `count`, or null if the key isn't one of the group's. */
export function radioKeyTarget(key: string, index: number, count: number): number | null {
  if (count < 1 || index < 0) return null
  switch (key) {
    case "ArrowRight":
    case "ArrowDown":
      return (index + 1) % count
    case "ArrowLeft":
    case "ArrowUp":
      return (index - 1 + count) % count
    case "Home":
      return 0
    case "End":
      return count - 1
    default:
      return null
  }
}
