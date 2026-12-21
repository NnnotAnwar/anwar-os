import "server-only"
import { OsbotApiError, osbotRoute, parseInput } from "@/modules/osbot/api"
import { actions, MaintenanceInputError } from "./actions"
import { logIdInput } from "./schema"
import {
  ackReminders,
  ackRemindersInput,
  doneFromBot,
  doneFromBotInput,
  remindersDue,
  snoozeFromBot,
  snoozeFromBotInput,
} from "./osbot"

// Handlers for /api/internal/osbot/maintenance/*; the files under
// src/app/api/internal/osbot/maintenance/ re-export them. Signed and run as
// the site owner like every osbot endpoint (src/modules/osbot/api.ts).

/** A missing item or a refused step (already done, a one-off skipped…): 404 "gone" with the message. */
async function friendly<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (error) {
    if (error instanceof MaintenanceInputError) throw new OsbotApiError(404, "gone", error.message)
    throw error
  }
}

/** GET maintenance/reminders/due: reminder cards due now (10:00 owner time), not sent yet. */
export const maintenanceRemindersDueGET = osbotRoute(async ({ owner }) => remindersDue(owner.timezone))

/** POST maintenance/reminders/ack { keys } once sent: idempotent. */
export const maintenanceRemindersAckPOST = osbotRoute(async ({ body }) => ackReminders(parseInput(ackRemindersInput, body)))

/** POST maintenance/done { id }: done today; the due date moves on. */
export const maintenanceDonePOST = osbotRoute(async ({ body }) => friendly(() => doneFromBot(parseInput(doneFromBotInput, body))))

/** POST maintenance/snooze { id, period: "week" | "month" }. */
export const maintenanceSnoozePOST = osbotRoute(async ({ body }) => friendly(() => snoozeFromBot(parseInput(snoozeFromBotInput, body))))

/** POST maintenance/undo { logId }: ↩ Undo of ✓ Done. */
export const maintenanceUndoPOST = osbotRoute(async ({ body }) =>
  friendly(async () => {
    const r = await actions.undo.handler(parseInput(logIdInput, body))
    return { id: r.item.id, title: r.item.title, dueOn: r.item.dueOn }
  }),
)
