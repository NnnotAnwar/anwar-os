import "server-only"
import { osbotRoute, parseInput } from "./api"
import { ackClosing, closingCard, closingDayInput, closingDue, closingResetInput, closingToggleInput, resetClosing, toggleClosing } from "./closing"

// osbot's closing checklist under /api/internal/osbot/closing*: the list on
// demand (/closing), the once-a-minute "is it due?", the ack that sends it once
// a work day (and clears the note's ticks), and a tap on an item.

/** GET closing: the list as it stands, for the owner's today. */
export const closingGET = osbotRoute(async ({ owner }) => closingCard(owner.timezone))

/** GET closing/due: { due, date, card } — the fresh list only when it should go out now. */
export const closingDueGET = osbotRoute(async ({ owner }) => closingDue(owner.timezone))

/** POST closing/ack { date } once the list is sent. */
export const closingAckPOST = osbotRoute(async ({ body }) => ackClosing(parseInput(closingDayInput, body)))

/** POST closing/toggle { line, date? }: ticks or unticks that item in the note; returns the list. */
export const closingTogglePOST = osbotRoute(async ({ body, owner }) => toggleClosing(parseInput(closingToggleInput, body), owner.timezone))

/** POST closing/reset { date? }: ↺ Start over, every tick cleared; returns the list. */
export const closingResetPOST = osbotRoute(async ({ body, owner }) => resetClosing(parseInput(closingResetInput, body), owner.timezone))
