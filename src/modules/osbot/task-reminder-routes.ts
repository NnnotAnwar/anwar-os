import "server-only"
import { osbotRoute, parseInput } from "./api"
import { ackTaskReminders, ackTaskRemindersInput, taskRemindersDue } from "./task-reminders"

// osbot's task reminders under /api/internal/osbot/tasks/reminders/*.

/** GET tasks/reminders/due: { items } — tasks whose time has come, not sent yet. */
export const taskRemindersDueGET = osbotRoute(async ({ owner }) => taskRemindersDue(owner.timezone))

/** POST tasks/reminders/ack { keys } once sent. */
export const taskRemindersAckPOST = osbotRoute(async ({ body }) => ackTaskReminders(parseInput(ackTaskRemindersInput, body)))
