import "server-only"
import { osbotRoute, parseInput } from "@/modules/osbot/api"
import { ackReminders, ackRemindersInput, remindersDue } from "./osbot"

// Handlers for /api/internal/osbot/trips/*; the files under
// src/app/api/internal/osbot/trips/ re-export them. Signed and run as the
// site owner like every osbot endpoint (src/modules/osbot/api.ts).

/** GET trips/reminders/due: "you leave tomorrow" cards due now (18:00 owner time on the eve), not sent yet. */
export const tripRemindersDueGET = osbotRoute(async ({ owner }) => remindersDue(owner.timezone))

/** POST trips/reminders/ack { keys } once sent: idempotent. */
export const tripRemindersAckPOST = osbotRoute(async ({ body }) => ackReminders(parseInput(ackRemindersInput, body)))
