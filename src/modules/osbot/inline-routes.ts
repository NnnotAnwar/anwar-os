import "server-only"
import { osbotRoute, parseInput } from "./api"
import { inline, inlineInput } from "./inline"

// /api/internal/osbot/inline: osbot's inline mode (inline.ts).

/** GET inline?q=coffee → { query, items: [{ id, kind, title, description, url, text, cut, thumbnail }], failed }. No q: the defaults. */
export const inlineGET = osbotRoute(async ({ url }) => inline(parseInput(inlineInput, Object.fromEntries(url.searchParams))))
