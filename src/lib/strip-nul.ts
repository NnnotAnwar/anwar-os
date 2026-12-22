/**
 * `value` with every NUL character (U+0000) removed from its strings, however
 * deeply nested. Postgres text and jsonb can't hold NUL: a single one in an
 * API, MCP or sync body failed the whole insert with a 500. Applied where
 * request bodies are parsed (src/core/api-v1, mcp, offline-sync, internal-api),
 * and to every action handler (defineAction), which is where server actions end.
 * Other values (numbers, dates, …) pass through untouched.
 */
export function stripNul<T>(value: T): T {
  if (typeof value === "string") return (value.includes("\0") ? value.replaceAll("\0", "") : value) as T
  if (Array.isArray(value)) return value.map(stripNul) as T
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [stripNul(k), stripNul(v)])) as T
  }
  return value
}
