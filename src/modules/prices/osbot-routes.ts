import "server-only"
import { OsbotApiError, osbotRoute, parseInput } from "@/modules/osbot/api"
import { ackAlerts, ackAlertsInput, alertsDue, checkFromBot, PricesInputError, resumeFromBot, stopFromBot, watchIdFromBotInput } from "./osbot"

// Handlers for /api/internal/osbot/prices/*; the files under
// src/app/api/internal/osbot/prices/ re-export them. Signed and run as the
// site owner like every osbot endpoint (src/modules/osbot/api.ts).

/** A missing watch or a refused step: 404 "gone" with the message. */
async function friendly<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (error) {
    if (error instanceof PricesInputError) throw new OsbotApiError(404, "gone", error.message)
    throw error
  }
}

/** POST prices/check: the background run (a few due pages, one per shop). */
export const pricesCheckPOST = osbotRoute(async () => checkFromBot())

/** GET prices/alerts/due: drop / target / back-in-stock cards not sent yet. */
export const pricesAlertsDueGET = osbotRoute(async () => alertsDue())

/** POST prices/alerts/ack { keys } once sent: idempotent. */
export const pricesAlertsAckPOST = osbotRoute(async ({ body }) => ackAlerts(parseInput(ackAlertsInput, body)))

/** POST prices/stop { id }: ⏸ Stop watching. */
export const pricesStopPOST = osbotRoute(async ({ body }) => friendly(() => stopFromBot(parseInput(watchIdFromBotInput, body))))

/** POST prices/resume { id }: ▶ Resume. */
export const pricesResumePOST = osbotRoute(async ({ body }) => friendly(() => resumeFromBot(parseInput(watchIdFromBotInput, body))))
