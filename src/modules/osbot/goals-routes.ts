import "server-only"
import { GoalInputError } from "@/modules/goals/actions"
import { OsbotApiError, osbotRoute, parseInput } from "./api"
import { goalLogInput, goalsCard, goalSetInput, logGoal, setGoal } from "./goals"

// /api/internal/osbot/goals/*: osbot's /goals card (goals.ts). Signed and run as
// the site owner like every osbot endpoint (api.ts).

/** A goal that is gone is a 404 the bot shows as "Not there any more". */
async function changing<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (error instanceof GoalInputError) throw new OsbotApiError(404, "gone", error.message)
    throw error
  }
}

/** GET goals: this year's active goals → { year, yearPercent, goals: [{ id, title, label, percent, pace, measurable, … }], total, url }. */
export const goalsGET = osbotRoute(async ({ owner }) => goalsCard(owner.timezone))

/** POST goals/log { id, by }: adds `by` to a measurable goal → { goal, …the card }. */
export const goalsLogPOST = osbotRoute(async ({ body, owner }) => changing(() => logGoal(parseInput(goalLogInput, body), owner.timezone)))

/** POST goals/set { id, value }: where a measurable goal stands now → { goal, …the card }. */
export const goalsSetPOST = osbotRoute(async ({ body, owner }) => changing(() => setGoal(parseInput(goalSetInput, body), owner.timezone)))
