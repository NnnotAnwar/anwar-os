import { sql, type SQL, type SQLWrapper } from "drizzle-orm"

/**
 * A `%…%` pattern for ILIKE that matches `text` literally: `%`, `_` and `\` in
 * user input are escaped instead of acting as wildcards. The value itself is
 * always sent as a bound parameter, never spliced into SQL. NUL characters are
 * dropped: Postgres text can't hold one, and the query would fail instead.
 */
export function likeContains(text: string) {
  return `%${text.replaceAll("\0", "").replace(/[\\%_]/g, "\\$&")}%`
}

/**
 * `value` folded for search in Postgres: accents dropped, then lowercased
 * (app.search_fold, migration 0108). The trigram indexes are built on this
 * same expression, so a folded column keeps using them.
 */
export function searchFold(value: SQLWrapper | string): SQL {
  return sql`app.search_fold(${value})`
}

/**
 * `column` matches the LIKE `pattern` (usually likeContains(query)) ignoring
 * accents and case: "najemni" finds "Nájemní smlouva". Use it instead of
 * ilike() for anything the owner searches.
 */
export function foldedLike(column: SQLWrapper, pattern: string): SQL {
  return sql`${searchFold(column)} like ${searchFold(pattern)}`
}
