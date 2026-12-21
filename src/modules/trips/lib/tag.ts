// A trip's Budget tag: what its expenses carry ("250 dinner #lisbon" in the
// expense bot or quick add). Letters, digits, "-" and "_", up to 40
// characters, unique per owner whatever the case. Pure; client-safe.

export const MAX_TAG_CHARS = 40
export const TAG_SHAPE = /^[\p{L}\p{N}_-]{1,40}$/u

/** "Lisbon & Porto 2027" → "lisbon-porto-2027". Accents are kept (they're letters). */
export function slugTag(name: string): string {
  const slug = name
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_TAG_CHARS)
    .replace(/-+$/g, "")
  return slug || "trip"
}

/** `wanted`, or wanted-2, wanted-3… the first one no other trip uses (case-insensitive). */
export function uniqueTag(wanted: string, taken: readonly string[]): string {
  const used = new Set(taken.map((t) => t.toLocaleLowerCase()))
  if (!used.has(wanted.toLocaleLowerCase())) return wanted
  for (let n = 2; ; n++) {
    const suffix = `-${n}`
    const candidate = `${wanted.slice(0, MAX_TAG_CHARS - suffix.length)}${suffix}`
    if (!used.has(candidate.toLocaleLowerCase())) return candidate
  }
}

/** "#lisbon" → "lisbon". */
export const cleanTag = (tag: string) => tag.trim().replace(/^#+/, "")
