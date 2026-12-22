import "server-only"
import { osbotRoute, parseInput } from "@/modules/osbot/api"
import { transportQueryInput, transportReply } from "./osbot"

// Handler for /api/internal/osbot/transport; the file under
// src/app/api/internal/osbot/transport/ re-exports it. Signed and run as the
// site owner like every osbot endpoint (src/modules/osbot/api.ts).

/**
 * GET transport[?stop=<saved id> | ?q=<stop name> | ?platform=<GTFS id>]:
 * /bus. 503 transport_disabled without GOLEMIO_API_KEY; 502
 * transport_unavailable when the stop search can't reach Golemio.
 */
export const transportGET = osbotRoute(async ({ url, owner }) => transportReply(parseInput(transportQueryInput, Object.fromEntries(url.searchParams)), owner.timezone))
