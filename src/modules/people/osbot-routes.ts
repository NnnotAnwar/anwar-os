import "server-only"
import { OsbotApiError, osbotRoute, parseInput } from "@/modules/osbot/api"
import { PeopleInputError } from "./actions"
import {
  ackBirthdays,
  ackBirthdaysInput,
  ackNudge,
  ackNudgeInput,
  birthdaysDue,
  lookup,
  lookupInput,
  nudgeDue,
  personCard,
  personInput,
  talkedFromBot,
  talkedFromBotInput,
} from "./osbot"

// Handlers for /api/internal/osbot/people/*; the files under
// src/app/api/internal/osbot/people/ re-export them. Signed and run as the
// site owner like every osbot endpoint (src/modules/osbot/api.ts).

async function gone<T>(fn: () => Promise<T>) {
  try {
    return await fn()
  } catch (error) {
    if (error instanceof PeopleInputError) throw new OsbotApiError(404, "gone", error.message)
    throw error
  }
}

/** GET people/birthdays/due: birthday cards due now (10:00 owner time, 3 days before and on the day), not sent yet. */
export const peopleBirthdaysDueGET = osbotRoute(async ({ owner }) => birthdaysDue(owner.timezone))

/** POST people/birthdays/ack { keys } once sent: idempotent. */
export const peopleBirthdaysAckPOST = osbotRoute(async ({ body }) => ackBirthdays(parseInput(ackBirthdaysInput, body)))

/** GET people/nudge/due: the Saturday "time to catch up" card, when due and someone is overdue. */
export const peopleNudgeDueGET = osbotRoute(async ({ owner }) => nudgeDue(owner.timezone))

/** POST people/nudge/ack { week: "<Monday>" } once sent. */
export const peopleNudgeAckPOST = osbotRoute(async ({ body }) => ackNudge(parseInput(ackNudgeInput, body)))

/** POST people/talked { id, note? }: "Talked today" from a card. */
export const peopleTalkedPOST = osbotRoute(async ({ body }) => gone(() => talkedFromBot(parseInput(talkedFromBotInput, body))))

/** GET people?q=: /people <name> (one card, or the matches); without q, the upcoming overview. */
export const peopleGET = osbotRoute(async ({ url }) => lookup(parseInput(lookupInput, Object.fromEntries(url.searchParams))))

/** GET people/card?id=: one person's card (a button on the matches list). */
export const peopleCardGET = osbotRoute(async ({ url }) => gone(() => personCard(parseInput(personInput, Object.fromEntries(url.searchParams)))))
