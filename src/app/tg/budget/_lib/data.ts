import "server-only"
import type { Viewer } from "@/core/auth"
import { actions } from "@/modules/budget/actions"
import { addDaysIso, todayIn } from "@/modules/budget/lib/dates"
import { defaultAccountId } from "@/modules/budget/lib/quick-add"
import { ensureSetup } from "@/modules/budget/routes/shell"
import { categoryUsage, hasSeveralCurrencies, pickerCategories, type PickerCategory } from "./mini-budget"

/** "Most used" looks this far back, like the expense bot's picker. */
const USAGE_DAYS = 90

export type EntryAccount = { id: string; name: string; currency: string }

/** What the entry form needs: accounts, both kinds of categories in chip order, today. */
export type EntryData = {
  today: string
  locale: string
  accounts: EntryAccount[]
  defaultAccountId: string | null
  /** Show the account picker: the open accounts use more than one currency. */
  pickAccount: boolean
  expense: PickerCategory[]
  income: PickerCategory[]
}

/**
 * Loads through Budget's own actions (asViewer inside, so RLS scopes every
 * query to the signed-in viewer). Call after requireMiniAppViewer().
 */
export async function loadEntryData(viewer: Viewer): Promise<EntryData> {
  await ensureSetup()
  const today = todayIn(viewer.timezone)
  const [accounts, categories, recent] = await Promise.all([
    actions.listAccounts.handler({ includeArchived: false }),
    actions.listCategories.handler({ includeArchived: false }),
    actions.listTransactions.handler({ from: addDaysIso(today, -USAGE_DAYS), to: today, limit: 2000 }),
  ])
  const usage = categoryUsage(recent)
  return {
    today,
    locale: viewer.locale,
    accounts: accounts.map(({ id, name, currency }) => ({ id, name, currency })),
    defaultAccountId: defaultAccountId(accounts),
    pickAccount: hasSeveralCurrencies(accounts),
    expense: pickerCategories(categories, usage, "expense"),
    income: pickerCategories(categories, usage, "income"),
  }
}
