import "server-only"
import { osbotRoute, parseInput } from "@/modules/osbot/api"
import { ackAlerts, ackAlertsInput, alertsDue, muteToday } from "./osbot"

// Handlers for /api/internal/osbot/weather/*; the files under
// src/app/api/internal/osbot/weather/ re-export them. Signed and run as the
// site owner like every osbot endpoint (src/modules/osbot/api.ts).

/** GET weather/alerts/due: rain / air alerts due now (inside a window, not muted), not sent yet. */
export const weatherAlertsDueGET = osbotRoute(async ({ owner }) => alertsDue(owner.timezone))

/** POST weather/alerts/ack { keys } once sent: idempotent. */
export const weatherAlertsAckPOST = osbotRoute(async ({ body }) => ackAlerts(parseInput(ackAlertsInput, body)))

/** POST weather/alerts/mute: 🔕 Mute today (the owner's day). */
export const weatherAlertsMutePOST = osbotRoute(async ({ owner }) => muteToday(owner.timezone))
