import Link from "next/link"
import { actions } from "../actions"
import { CategoryIcon, StatusChip } from "../components/bits"
import { SOON_DAYS } from "../lib/status"

const SHOWN = 3

/**
 * Today: what's overdue or due in the next 30 days, most pressing first. With
 * nothing coming up the tile hides itself: Today hides a widget section that
 * renders `data-widget-empty`.
 */
export async function DueMaintenance() {
  const { items } = await actions.upcoming.handler({ days: SOON_DAYS, includeOverdue: true })
  if (items.length === 0) return <span data-widget-empty hidden />
  const more = items.length - SHOWN
  return (
    <div className="grid gap-1">
      <ul className="motion-list grid gap-1">
        {items.slice(0, SHOWN).map((item) => (
          <li key={item.id}>
            <Link
              href={`/app/maintenance/${item.id}`}
              className="press -mx-2 flex min-h-12 items-center gap-3 rounded-lg px-2 py-1 outline-none hover:bg-track focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <CategoryIcon category={item.category} tone={item.status.tone} />
              <span className="grid min-w-0 flex-1 gap-0.5">
                <span className="text-body-strong truncate">{item.title}</span>
                <span className="text-caption truncate text-muted-foreground">{item.status.detail}</span>
              </span>
              <StatusChip status={item.status} className="max-sm:hidden" />
            </Link>
          </li>
        ))}
      </ul>
      {more > 0 && (
        <Link href="/app/maintenance" className="text-caption w-fit rounded py-1 text-text-accent outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">
          {more === 1 ? "1 more coming up" : `${more} more coming up`}
        </Link>
      )}
    </div>
  )
}
