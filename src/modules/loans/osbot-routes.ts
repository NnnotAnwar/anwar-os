import "server-only"
import { OsbotApiError, osbotRoute, parseInput } from "@/modules/osbot/api"
import { ackReminders, ackRemindersInput, idFromBotInput, LoanInputError, remindersDue, reopenFromBot, returnedFromBot, snoozeFromBot } from "./osbot"

// Handlers for /api/internal/osbot/loans/*; the files under
// src/app/api/internal/osbot/loans/ re-export them. Signed and run as the
// site owner like every osbot endpoint (src/modules/osbot/api.ts).

/** A missing entry or a refused step (already closed…): 404 "gone" with the message. */
async function gone<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (error) {
    if (error instanceof LoanInputError) throw new OsbotApiError(404, "gone", error.message)
    throw error
  }
}

/** GET loans/reminders/due: reminder cards due now (10:00 owner time on the return or reminder day), not sent yet. */
export const loansRemindersDueGET = osbotRoute(async ({ owner }) => remindersDue(owner.timezone))

/** POST loans/reminders/ack { keys } once sent: idempotent. */
export const loansRemindersAckPOST = osbotRoute(async ({ body }) => ackReminders(parseInput(ackRemindersInput, body)))

/** POST loans/returned { id }: ✓ Returned today. */
export const loansReturnedPOST = osbotRoute(async ({ body }) => gone(() => returnedFromBot(parseInput(idFromBotInput, body))))

/** POST loans/reopen { id }: ↩ Undo of ✓ Returned. */
export const loansReopenPOST = osbotRoute(async ({ body }) => gone(() => reopenFromBot(parseInput(idFromBotInput, body))))

/** POST loans/snooze { id }: ⏰ remind again in a week. */
export const loansSnoozePOST = osbotRoute(async ({ body }) => gone(() => snoozeFromBot(parseInput(idFromBotInput, body))))
