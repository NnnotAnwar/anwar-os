"use client"

import { useState } from "react"
import { Alarm, Check, ChevronDown, ExternalLink } from "@/components/icons"
import { Collapse } from "@/components/motion/presence"
import { OpenFullApp } from "@/components/telegram/mini-app-frame"
import { OutboundLink } from "@/components/telegram/outbound-link"
import { haptic } from "@/components/telegram/web-app"
import { cn } from "@/lib/utils"
import { formatMoney } from "@/modules/budget/lib/money"
import { CategoryIcon } from "@/modules/maintenance/components/bits"
import { useItemActions } from "@/modules/maintenance/components/use-item-actions"
import { categoryLabels } from "@/modules/maintenance/lib/categories"
import { formatDate } from "@/modules/maintenance/lib/dates"
import { groupOf } from "@/modules/maintenance/lib/status"
import type { MaintenanceItem } from "@/modules/maintenance/schema"
import { Empty, Section } from "../../today/_components/bits"

/**
 * The Maintenance Mini App: what's overdue and what's due in the next 30 days,
 * each with ✓ Done (Undo in the toast) and ⏰ a week / a month, through the
 * maintenance module's own actions (useItemActions, as on /app/maintenance).
 * Tapping an item shows its schedule, when it was last done and its notes.
 */
export function MaintenanceScreen({ items, later }: { items: MaintenanceItem[]; later: number }) {
  const overdue = items.filter((i) => groupOf(i.status) === "overdue")
  const soon = items.filter((i) => groupOf(i.status) === "soon")

  return (
    <div className="grid gap-5">
      {overdue.length === 0 && soon.length === 0 ? (
        <Empty>Nothing overdue and nothing due in the next 30 days.</Empty>
      ) : (
        <>
          {overdue.length > 0 && (
            <Section title="Overdue" meta={overdue.length}>
              <ItemList items={overdue} />
            </Section>
          )}
          {soon.length > 0 && (
            <Section title="Due soon" meta={soon.length}>
              <ItemList items={soon} />
            </Section>
          )}
        </>
      )}
      {later > 0 && (
        <p className="text-caption px-1 text-muted-foreground tabular-nums">
          +{later} later in the full app
        </p>
      )}
    </div>
  )
}

function ItemList({ items }: { items: MaintenanceItem[] }) {
  return (
    <ul className="motion-list grid gap-2">
      {items.map((item) => (
        <ItemCard key={item.id} item={item} />
      ))}
    </ul>
  )
}

const actionClass =
  "text-small inline-flex h-11 min-w-0 items-center justify-center gap-1.5 rounded-lg px-2 font-semibold outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"

function ItemCard({ item }: { item: MaintenanceItem }) {
  const [open, setOpen] = useState(false)
  const { pending, done, snooze } = useItemActions()
  const detailsId = `mt-${item.id}`

  return (
    <li className={cn("glass grid gap-2 rounded-xl p-2", pending && "opacity-70")} aria-busy={pending || undefined}>
      <button
        type="button"
        onClick={() => {
          haptic("select")
          setOpen((v) => !v)
        }}
        aria-expanded={open}
        aria-controls={detailsId}
        className="flex min-h-14 w-full items-center gap-3 rounded-lg px-1.5 py-1 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <CategoryIcon category={item.category} tone={item.status.tone} />
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="text-body-strong break-words">{item.title}</span>
          <span
            className={cn(
              "text-caption tabular-nums",
              item.status.tone === "overdue" ? "text-destructive" : item.status.tone === "today" ? "text-warning-text" : "text-muted-foreground",
            )}
          >
            {item.status.detail}
          </span>
        </span>
        <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform duration-(--duration-enter)", open && "rotate-180")} />
      </button>

      <Collapse id={detailsId} open={open}>
        <dl className="text-small mx-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 rounded-lg bg-track px-3 py-2.5">
          <dt className="text-muted-foreground">Repeats</dt>
          <dd className="min-w-0">{item.scheduleLabel}</dd>
          <dt className="text-muted-foreground">Last done</dt>
          <dd className="min-w-0 tabular-nums">{item.lastDoneOn ? formatDate(item.lastDoneOn) : "Not logged yet"}</dd>
          <dt className="text-muted-foreground">Category</dt>
          <dd className="min-w-0">{categoryLabels[item.category]}</dd>
          {item.cost && (
            <>
              <dt className="text-muted-foreground">Usually</dt>
              <dd className="min-w-0 tabular-nums">≈ {formatMoney(item.cost.minor, item.cost.currency)}</dd>
            </>
          )}
          {item.notes && (
            <>
              <dt className="text-muted-foreground">Notes</dt>
              <dd className="min-w-0 break-words whitespace-pre-line">{item.notes}</dd>
            </>
          )}
          <dd className="col-span-2 -mb-1 flex flex-wrap items-center gap-x-3">
            {item.link && (
              <OutboundLink
                href={item.link}
                className="text-small inline-flex h-11 items-center gap-1 text-text-accent outline-none hover:underline underline-offset-4 focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                Link
                <ExternalLink className="size-3.5" />
              </OutboundLink>
            )}
            <OpenFullApp href={`/app/maintenance/${item.id}`} label="History in anwar.os" />
          </dd>
        </dl>
      </Collapse>

      <div className="grid grid-cols-[1.2fr_1fr_1fr] gap-1.5">
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            haptic("success")
            done(item)
          }}
          aria-label={`Mark ${item.title} done`}
          className={cn(actionClass, "bg-primary text-primary-foreground hover:bg-primary/90")}
        >
          <Check className="size-4 shrink-0" />
          Done
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            haptic("light")
            snooze(item, "week")
          }}
          aria-label={`Snooze ${item.title} for a week`}
          className={cn(actionClass, "bg-track text-foreground hover:bg-muted")}
        >
          <Alarm className="size-4 shrink-0 text-muted-foreground" />1 week
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            haptic("light")
            snooze(item, "month")
          }}
          aria-label={`Snooze ${item.title} for a month`}
          className={cn(actionClass, "bg-track text-foreground hover:bg-muted")}
        >
          <Alarm className="size-4 shrink-0 text-muted-foreground" />1 month
        </button>
      </div>
    </li>
  )
}
