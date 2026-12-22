import "server-only"
import { OsbotApiError, osbotRoute, parseInput } from "@/modules/osbot/api"
import { ParcelInputError } from "./actions"
import { ackUpdates, ackUpdatesInput, listForBot, pickedUp, pickedUpInput, refresh, updatesDue } from "./osbot"

// Handlers for /api/internal/osbot/parcels/*; the files under
// src/app/api/internal/osbot/parcels/ re-export them. Signed and run as the
// site owner like every osbot endpoint (src/modules/osbot/api.ts).

/** POST parcels/refresh: checks the parcels whose next check has come (osbot calls it once a minute). */
export const parcelsRefreshPOST = osbotRoute(async () => refresh())

/** GET parcels/updates/due: status-change cards not sent yet. */
export const parcelsUpdatesDueGET = osbotRoute(async ({ owner }) => updatesDue(owner.timezone))

/** POST parcels/updates/ack { keys } once sent: idempotent. */
export const parcelsUpdatesAckPOST = osbotRoute(async ({ body }) => ackUpdates(parseInput(ackUpdatesInput, body)))

/** POST parcels/picked-up { id }: ✓ Picked up; archives it. */
export const parcelsPickedUpPOST = osbotRoute(async ({ body, owner }) => {
  try {
    return await pickedUp(parseInput(pickedUpInput, body), owner.timezone)
  } catch (error) {
    if (error instanceof ParcelInputError) throw new OsbotApiError(404, "gone", error.message)
    throw error
  }
})

/** GET parcels: /parcels in the bot. */
export const parcelsListGET = osbotRoute(async () => listForBot())
