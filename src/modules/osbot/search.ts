import "server-only"
import { z } from "zod"
import type { Viewer } from "@/core/auth"
import { runSearch } from "@/core/search"
import { SEARCH_MAX_QUERY } from "@/core/search-rank"
import { topHits } from "./lib/search"

// osbot's /find: the app's global search (src/core/search.ts, the same one as
// ⌘K), as the owner, flattened into one short list for a Telegram card. Runs
// inside actAs(owner) (api.ts), so every module searches through RLS.

function baseUrl() {
  return (process.env.BETTER_AUTH_URL ?? "").replace(/\/+$/, "")
}

/** The card lists this many. */
export const FIND_SHOWN = 8

export const findInput = z.object({ q: z.string().trim().min(1, "Type something to find.").max(SEARCH_MAX_QUERY, "That's too long to search for.") })

export async function find(owner: Pick<Viewer, "role">, { q }: z.infer<typeof findInput>) {
  const result = await runSearch(owner, q)
  return { query: result.query, ...topHits(result, FIND_SHOWN, baseUrl()), failed: result.failed }
}
