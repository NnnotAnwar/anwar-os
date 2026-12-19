import "server-only"
import { osbotRoute, parseInput } from "./api"
import { find, findInput } from "./search"

// /api/internal/osbot/search: osbot's /find (search.ts). Its own file, so the
// module registry the global search needs is loaded by this route only.

/** GET search?q=coffee → { query, items: [{ module, moduleName, title, meta, url }], more, failed }. */
export const searchGET = osbotRoute(async ({ url, owner }) => find(owner, parseInput(findInput, Object.fromEntries(url.searchParams))))
