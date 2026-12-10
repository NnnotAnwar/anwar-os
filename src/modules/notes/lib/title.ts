/**
 * A title for a note written without one: its first line of text, without
 * Markdown marks, at most 80 characters (cut at a word). "" when the body has
 * no words yet.
 */
export function titleFromBody(body: string, max = 80): string {
  for (const raw of body.split("\n")) {
    const line = raw
      .replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+|```\w*)/, "")
      .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/[*_`~]+/g, "")
      .replace(/\s+/g, " ")
      .trim()
    // A line of only marks ("/" that opened the block menu, "---") is no title.
    if (!/[\p{L}\p{N}]/u.test(line)) continue
    if (line.length <= max) return line
    const cut = line.slice(0, max)
    const space = cut.lastIndexOf(" ")
    return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`
  }
  return ""
}
