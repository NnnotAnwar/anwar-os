"use client"

import { useState, useTransition, type FormEvent } from "react"
import { toast } from "sonner"
import { ArrowRight, Check, Flag } from "@/components/icons"
import { fieldClass } from "@/components/editor-fields"
import { MainAction } from "@/components/telegram/main-action"
import { haptic } from "@/components/telegram/web-app"
import { createInFlight, safeAction } from "@/lib/optimistic"
import { removeWithUndo } from "@/lib/undo-toast"
import { cn } from "@/lib/utils"
import { formatDayMonth } from "@/modules/calendar/lib/format"
import type { Task } from "@/modules/tasks/schema"
import { completeTask, quickAddTask, scheduleTask } from "@/modules/tasks/server-actions"
import { addIsoDays, lateLabel, splitByDue } from "../_lib/today"
import { Empty, Section } from "./bits"

/** "20 Dec" for a YYYY-MM-DD (a calendar date, so read in UTC). */
function dayLabel(iso: string) {
  return formatDayMonth(new Date(`${iso}T00:00:00Z`), "en", "UTC")
}

/**
 * Today's tasks in the Mini App: overdue first, then today's. Done and
 * Tomorrow take the task away at once with an Undo (the write runs when the
 * Undo window ends, src/lib/undo-toast.ts). Quick add files undated tasks
 * under today and understands the same shorthand as the app ("call bank
 * tomorrow 10:00 !high #Home").
 */
export function TodayTasks({ tasks, total, today }: { tasks: Task[]; total: number; today: string }) {
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set())
  const [text, setText] = useState("")
  const [adding, startAdding] = useTransition()
  // `adding` shows a frame late: a double tap on the MainButton added the task twice.
  const [once] = useState(createInFlight)

  const visible = tasks.filter((t) => !hidden.has(t.id))
  const { overdue, today: due } = splitByDue(visible, today)
  const tomorrow = addIsoDays(today, 1)

  const hide = (id: string) => setHidden((s) => new Set(s).add(id))
  const show = (id: string) =>
    setHidden((s) => {
      const next = new Set(s)
      next.delete(id)
      return next
    })

  function complete(task: Task) {
    haptic("success")
    removeWithUndo({
      message: "Done",
      hide: () => hide(task.id),
      restore: () => show(task.id),
      commit: () => completeTask({ id: task.id }),
    })
  }

  function postpone(task: Task) {
    haptic("select")
    removeWithUndo({
      message: `Moved to tomorrow, ${dayLabel(tomorrow)}`,
      hide: () => hide(task.id),
      restore: () => show(task.id),
      commit: () => scheduleTask({ id: task.id, dueDate: tomorrow }),
    })
  }

  function add(event?: FormEvent) {
    event?.preventDefault()
    const value = text.trim()
    if (!value || adding) return
    startAdding(() =>
      once(async () => {
        const result = await safeAction(() => quickAddTask({ text: value, dueToday: true, today }))
        if (!result.ok) {
          haptic("error")
          toast.error(result.error)
          return
        }
        haptic("success")
        setText("")
        const on = result.value.dueDate
        toast.success(on && on !== today ? `Added for ${dayLabel(on)}` : "Added for today")
      }),
    )
  }

  const more = total - tasks.length

  return (
    <div className="grid gap-5">
      <form onSubmit={add} className="flex gap-2">
        <label htmlFor="tg-quick-task" className="sr-only">
          New task
        </label>
        <input
          id="tg-quick-task"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Add a task for today…"
          enterKeyHint="done"
          autoComplete="off"
          maxLength={500}
          className={cn(fieldClass, "h-11 text-base md:h-11 md:text-base")}
        />
      </form>
      {text.trim() && <MainAction text="Add task" onClick={() => add()} pending={adding} />}

      {visible.length === 0 ? (
        <Empty>Nothing due today. Enjoy the space, or add something above.</Empty>
      ) : (
        <>
          {overdue.length > 0 && (
            <Section title="Overdue" meta={overdue.length}>
              <TaskRows tasks={overdue} today={today} onDone={complete} onTomorrow={postpone} />
            </Section>
          )}
          {due.length > 0 && (
            <Section title="Today" meta={due.length}>
              <TaskRows tasks={due} today={today} onDone={complete} onTomorrow={postpone} />
            </Section>
          )}
          {more > 0 && (
            <p className="text-caption px-1 text-muted-foreground tabular-nums">
              +{more} more in the full app
            </p>
          )}
        </>
      )}
    </div>
  )
}

function TaskRows({
  tasks,
  today,
  onDone,
  onTomorrow,
}: {
  tasks: Task[]
  today: string
  onDone: (task: Task) => void
  onTomorrow: (task: Task) => void
}) {
  return (
    <ul className="motion-list glass divide-y divide-border/60 rounded-xl">
      {tasks.map((task) => {
        const late = lateLabel(task.dueDate, today)
        return (
          <li key={task.id} className="flex items-center gap-1 py-1 pr-1 pl-1.5">
            <button
              type="button"
              onClick={() => onDone(task)}
              aria-label={`Mark "${task.title}" done`}
              className="group grid size-11 shrink-0 place-items-center rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <span className="grid size-6 place-items-center rounded-full border-2 border-muted-foreground/50 transition-colors group-active:border-accent-500 group-active:bg-accent-500">
                <Check className="size-3.5 text-white opacity-0 group-active:opacity-100" aria-hidden />
              </span>
            </button>
            <div className="min-w-0 flex-1 py-1.5">
              <p className="text-body break-words">
                {task.priority === "high" && <Flag className="mr-1 inline size-3.5 align-[-2px] text-text-accent" aria-label="High priority" />}
                {task.title}
              </p>
              {(late || task.dueTime) && (
                <p className="text-caption text-muted-foreground tabular-nums">
                  {late && <span className="text-destructive">{late}</span>}
                  {late && task.dueTime && " · "}
                  {task.dueTime}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => onTomorrow(task)}
              aria-label={`Move "${task.title}" to tomorrow`}
              className="text-small inline-flex h-11 shrink-0 items-center gap-1 rounded-lg px-2.5 text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              Tomorrow
              <ArrowRight className="size-3.5" aria-hidden />
            </button>
          </li>
        )
      })}
    </ul>
  )
}
