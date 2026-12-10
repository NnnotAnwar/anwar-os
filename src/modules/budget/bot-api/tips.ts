import "server-only"
import { and, eq, gte, lte, sql } from "drizzle-orm"
import { z } from "zod"
import { asViewer } from "@/core/auth"
import { InternalApiError } from "@/core/internal-api"
import { budgetTransactions as t } from "@/db/schema"
import { workShiftOn, type WorkShift } from "@/modules/calendar/work-days"
import { deliveredKeys, recordDeliveries } from "@/modules/osbot/deliveries"
import { dailySlot } from "@/modules/osbot/lib/schedule"
import { actions } from "../actions"
import { monthOf, monthRange, parseIsoDate } from "../lib/dates"
import { accountFor, budget } from "./service"

// "Tips today?" from the expense bot after a shift. At TIPS_TIME on a work day
// (a Work event in the calendar that day) GET tips/due says so, the bot asks,
// then acks (osbot_deliveries "tips"), so it asks once a day across restarts.
// The answer is income in the "Tips" category on the shift's day, in the
// default account; the category is made on the first answer.

/** When the question goes out: half an hour after the shift ends at 23:00. */
export const TIPS_TIME = "23:30"
/** Still asked this long after TIPS_TIME (the bot was restarting at 23:30), then not. */
const WINDOW_MINUTES = 150
export const TIPS_CATEGORY = "Tips"

const isoDate = z.string().refine((v) => parseIsoDate(v) !== null, "Use a real date (YYYY-MM-DD).")

/** "Thu 11 Dec" for a day. */
export const dayLabel = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`))

export type TipsDue = { due: boolean; date: string; label: string; shift: WorkShift | null }

/** Whether to ask now: inside the window after TIPS_TIME, a work day, not asked yet. */
export async function tipsDue(timezone: string, now = new Date()): Promise<TipsDue> {
  const slot = dailySlot(now, timezone, TIPS_TIME, WINDOW_MINUTES)
  const none: TipsDue = { due: false, date: slot.date, label: dayLabel(slot.date), shift: null }
  if (slot.state !== "due") return none
  if ((await deliveredKeys("tips", [slot.date])).has(slot.date)) return none
  const shift = await workShiftOn(slot.date, timezone)
  return shift ? { ...none, due: true, shift } : none
}

export const tipsDayInput = z.object({ date: isoDate })

/** The question for `date` was sent (idempotent). */
export async function ackTips({ date }: z.infer<typeof tipsDayInput>) {
  return { acked: await recordDeliveries("tips", [date]) }
}

/** The income category "Tips": the owner's (any case), or a new one. */
async function tipsCategory(): Promise<string> {
  const categories = await actions.listCategories.handler({ includeArchived: false })
  const found = categories.find((c) => c.kind === "income" && c.name.trim().toLowerCase() === TIPS_CATEGORY.toLowerCase())
  if (found) return found.id
  const { id } = await budget(() => actions.createCategory.handler({ name: TIPS_CATEGORY, kind: "income", parentId: null, color: "teal" }))
  return id
}

/** Tips received in `date`'s month so far, in minor units (the default account's currency). */
async function monthTips(categoryId: string, date: string): Promise<number> {
  const { from, to } = monthRange(monthOf(date))
  const [row] = await asViewer((tx) =>
    tx
      .select({ total: sql<number>`coalesce(sum(${t.amountMinor}), 0)::bigint` })
      .from(t)
      .where(and(eq(t.categoryId, categoryId), gte(t.occurredOn, from), lte(t.occurredOn, to))),
  )
  return Number(row?.total ?? 0)
}

export const saveTipsInput = z.object({
  date: isoDate,
  amountMinor: z.number().int().positive("The amount must be above zero.").max(1e11, "That amount is too large."),
})

export type SavedTips = { id: string; date: string; label: string; amountMinor: number; currency: string; monthMinor: number; month: string }

/** Records the tips as income on the shift's day. */
export async function saveTips({ date, amountMinor }: z.infer<typeof saveTipsInput>, timezone: string): Promise<SavedTips> {
  await actions.ensureSetup.handler({})
  const [accountId, categoryId, shift] = await Promise.all([accountFor(null), tipsCategory(), workShiftOn(date, timezone)])
  const accounts = await actions.listAccounts.handler({ includeArchived: false })
  const currency = accounts.find((a) => a.id === accountId)?.currency ?? "CZK"
  const { id } = await budget(() =>
    actions.createTransaction.handler({
      accountId,
      categoryId,
      amountMinor,
      occurredOn: date,
      note: shift ? `Tips · ${shift.title}` : "Tips",
      tags: [],
    }),
  )
  return { id, date, label: dayLabel(date), amountMinor, currency, monthMinor: await monthTips(categoryId, date), month: monthOf(date) }
}

export const undoTipsInput = z.object({ id: z.uuid("Not a transaction id.") })

/** Undo: deletes the tips transaction (only one in the Tips category). */
export async function undoTips({ id }: z.infer<typeof undoTipsInput>) {
  const [row] = await asViewer((tx) => tx.select({ categoryId: t.categoryId }).from(t).where(eq(t.id, id)))
  if (!row) throw new InternalApiError(404, "gone", "Those tips are already gone.")
  if (row.categoryId !== (await tipsCategory())) throw new InternalApiError(422, "not_tips", "That isn't a tips entry.")
  await actions.deleteTransactions.handler({ ids: [id] })
  return { deleted: true }
}
