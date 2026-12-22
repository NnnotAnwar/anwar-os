import "server-only"
import { OsbotApiError, osbotRoute, parseInput } from "@/modules/osbot/api"
import { ackReminders, ackRemindersInput, card, cardInput, lookup, lookupInput, remindersDue, WarrantyInputError } from "./osbot"

// Handlers for /api/internal/osbot/warranties/*; the files under
// src/app/api/internal/osbot/warranties/ re-export them. Signed and run as the
// site owner like every osbot endpoint (src/modules/osbot/api.ts).

async function gone<T>(fn: () => Promise<T>) {
  try {
    return await fn()
  } catch (error) {
    if (error instanceof WarrantyInputError) throw new OsbotApiError(404, "gone", error.message)
    throw error
  }
}

/** GET warranties/reminders/due: "warranty ends soon" cards due now (10:00 owner time, 30 and 7 days before), not sent yet. */
export const warrantiesRemindersDueGET = osbotRoute(async ({ owner }) => remindersDue(owner.timezone))

/** POST warranties/reminders/ack { keys } once sent: idempotent. */
export const warrantiesRemindersAckPOST = osbotRoute(async ({ body }) => ackReminders(parseInput(ackRemindersInput, body)))

/** GET warranties?q=: /warranty <name> (one card, the matches, or none); without q, what's under warranty. */
export const warrantiesGET = osbotRoute(async ({ url }) => lookup(parseInput(lookupInput, Object.fromEntries(url.searchParams))))

/** GET warranties/card?id=: one purchase's card (a button on the matches list). */
export const warrantiesCardGET = osbotRoute(async ({ url }) => gone(() => card(parseInput(cardInput, Object.fromEntries(url.searchParams)))))
