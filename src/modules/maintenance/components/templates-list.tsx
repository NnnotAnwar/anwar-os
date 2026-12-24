"use client"

import { useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Check, Plus } from "@/components/icons"
import { NAV_FORWARD } from "@/components/motion"
import { Button, buttonVariants } from "@/components/ui/button"
import { safeAction } from "@/lib/optimistic"
import { cn } from "@/lib/utils"
import { formatDate } from "../lib/dates"
import { describeSchedule } from "../lib/schedule"
import type { Template } from "../lib/templates"
import { createItem, deleteItem } from "../server-actions"
import { CategoryIcon } from "./bits"

export type TemplateRow = Template & { added: boolean }

/**
 * Starter templates. One with a fixed date (the tax return) is added in one
 * tap, with Undo; one whose date is personal (the policy anniversary, the last
 * STK) opens the form filled in, with the date to pick.
 */
export function TemplatesList({ templates }: { templates: TemplateRow[] }) {
  return (
    <ul className="motion-list grid gap-2 md:grid-cols-2" aria-label="Starter templates">
      {templates.map((t) => (
        <TemplateCard key={t.id} template={t} />
      ))}
    </ul>
  )
}

function TemplateCard({ template: t }: { template: TemplateRow }) {
  const router = useRouter()
  const [pending, start] = useTransition()

  function addNow() {
    start(async () => {
      const result = await safeAction(() => createItem({ title: t.title, category: t.category, schedule: t.schedule, remindDays: t.remindDays, notes: t.notes, link: t.link, template: t.id }))
      if (!result.ok) return void toast.error(result.error)
      const id = result.value.id
      toast.success(`Added · due ${formatDate(result.value.dueOn)}`, {
        action: {
          label: "Undo",
          onClick: () =>
            start(async () => {
              const undone = await safeAction(() => deleteItem({ id }))
              if (!undone.ok) toast.error(undone.error)
            }),
        },
      })
      router.refresh()
    })
  }

  return (
    <li className="glass grid content-start gap-2 rounded-xl p-4">
      <div className="flex items-start gap-3">
        <CategoryIcon category={t.category} />
        <div className="grid min-w-0 flex-1 gap-0.5">
          <p className="text-body-strong">{t.title}</p>
          <p className="text-caption text-muted-foreground">
            {/* A yearly date the owner picks has no day to show yet. */}
            {t.schedule.kind === "yearly" && t.date !== "fixed" ? "Every year" : describeSchedule(t.schedule)} · reminds{" "}
            {t.remindDays} {t.remindDays === 1 ? "day" : "days"} ahead
          </p>
        </div>
      </div>
      <p className="text-caption text-muted-foreground">{t.notes}</p>
      <div className="flex flex-wrap items-center gap-2 pt-1">
        {t.added ? (
          <span className="text-caption inline-flex h-11 items-center gap-1.5 text-muted-foreground md:h-8">
            <Check className="size-3.5" />
            Added
          </span>
        ) : t.date === "fixed" ? (
          <Button type="button" variant="outline" className="h-11 md:h-8" onClick={addNow} disabled={pending}>
            <Plus />
            Add
          </Button>
        ) : (
          <Link
            href={`/app/maintenance/new?template=${t.id}`}
            transitionTypes={NAV_FORWARD}
            className={cn(buttonVariants({ variant: "outline" }), "h-11 md:h-8")}
          >
            <Plus />
            Add…
          </Link>
        )}
        {!t.added && <span className="text-caption text-muted-foreground">{t.date === "fixed" ? "Date set for you" : "You pick the date"}</span>}
      </div>
    </li>
  )
}
