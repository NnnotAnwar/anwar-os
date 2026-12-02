"use client"

import Link from "next/link"
import { Check } from "@/components/icons"
import { cn } from "@/lib/utils"
import type { DayTask } from "../schema"

/** Where a task opens: its details in Tasks. */
export const taskHref = (id: string) => `/app/tasks?task=${id}`

/** A task's mark next to the events' category dots: a ring, ticked once done. */
export function TaskMark({ done, overdue, className }: { done: boolean; overdue?: boolean; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex size-3 shrink-0 items-center justify-center rounded-full border-[1.5px] border-accent-500",
        done && "bg-accent-500 text-white",
        overdue && !done && "border-warning-text",
        className,
      )}
    >
      {done && <Check className="size-2" />}
    </span>
  )
}

/** Overdue ones first (oldest first), then by time ("any time" ones lead, like all-day events), done ones last. */
export function sortDayTasks(tasks: DayTask[]) {
  return [...tasks].sort(
    (a, b) =>
      Number(a.done) - Number(b.done) ||
      Number(!a.overdueSince) - Number(!b.overdueSince) ||
      (a.overdueSince ?? "").localeCompare(b.overdueSince ?? "") ||
      (a.time ?? "").localeCompare(b.time ?? "") ||
      a.title.localeCompare(b.title),
  )
}

/** "12 Nov" for an ISO date. */
const shortDate = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`))

/** One agenda / day-panel row for a task, laid out like an event row; opens it in Tasks. */
export function DayTaskRow({ task }: { task: DayTask }) {
  return (
    <Link
      href={taskHref(task.id)}
      className={cn(
        "group flex w-full items-start gap-3 rounded-lg px-2 py-2 text-left outline-none hover:bg-white/40 focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:bg-white/5",
        task.done && "opacity-60",
      )}
    >
      <span className={cn("text-small w-[5.75rem] shrink-0 pt-px tabular-nums", task.overdueSince ? "text-warning-text" : "text-muted-foreground")}>
        {task.overdueSince ? "Overdue" : (task.time ?? "Any time")}
      </span>
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="text-body flex min-w-0 items-center gap-1.5">
          <TaskMark done={task.done} overdue={Boolean(task.overdueSince)} />
          <span className={cn("truncate", task.done && "line-through decoration-muted-foreground/60")}>{task.title}</span>
        </span>
        <span className={cn("text-caption", task.overdueSince ? "text-warning-text" : "text-muted-foreground")}>
          {task.done
            ? "Task · done"
            : task.overdueSince
              ? `Task · overdue since ${shortDate(task.overdueSince)}`
              : task.highPriority
                ? "Task · high priority"
                : "Task"}
        </span>
      </span>
    </Link>
  )
}
