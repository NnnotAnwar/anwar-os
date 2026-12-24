"use client"

import { useState, useTransition, type FormEvent } from "react"
import { toast } from "sonner"
import { CalendarPlus, Loader2Icon, Pause, Play, Plus, Refresh, Trash2 } from "@/components/icons"
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogConfirm,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { safeAction } from "@/lib/optimistic"
import { useCloseOnHide } from "@/lib/use-close-on-hide"
import { cn } from "@/lib/utils"
import { calendarCategories, categoryInfo, type CalendarCategory } from "../lib/categories"
import { removeCalendarSubscription, subscribeCalendar, syncCalendarSubscription, updateCalendarSubscription } from "../server-actions"
import type { Subscription } from "../subscriptions"

const selectClass =
  "h-9 rounded-lg border border-field-border bg-field px-2.5 text-base outline-none md:text-sm focus-visible:border-accent-500 focus-visible:ring-3 focus-visible:ring-ring/20 dark:[color-scheme:dark]"

/** "just now", "12 min ago", "3 h ago", "2 d ago". */
function ago(iso: string | null) {
  if (!iso) return "not synced yet"
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60_000)
  if (min < 1) return "synced just now"
  if (min < 60) return `synced ${min} min ago`
  if (min < 48 * 60) return `synced ${Math.round(min / 60)} h ago`
  return `synced ${Math.round(min / 1440)} d ago`
}

/**
 * Calendars subscribed to: ICS feeds (Shiftella's shifts, a timetable, a
 * Google calendar) copied into this calendar and kept in sync every 15 min.
 * Their events are read-only here. Shifts go in Work: that's what tells the
 * bots a day is a work day.
 */
export function SubscriptionsDialog({ initial }: { initial: Subscription[] }) {
  const [list, setList] = useState<Subscription[]>(initial)
  const [synced, setSynced] = useState(initial)
  if (initial !== synced) {
    setSynced(initial)
    setList(initial)
  }
  const [url, setUrl] = useState("")
  const [category, setCategory] = useState<CalendarCategory>("work")
  const [error, setError] = useState<string | null>(null)
  const [adding, startAdd] = useTransition()
  const [busyId, setBusyId] = useState<string | null>(null)
  const [removing, setRemoving] = useState<Subscription | null>(null)
  useCloseOnHide(removing !== null, () => setRemoving(null))
  const [removePending, startRemove] = useTransition()

  const replace = (sub: Subscription) => setList((l) => l.map((x) => (x.id === sub.id ? sub : x)))

  function add(e: FormEvent) {
    e.preventDefault()
    if (!url.trim()) return setError("Paste the calendar's link.")
    startAdd(async () => {
      const result = await safeAction(() => subscribeCalendar({ url, category }))
      if (!result.ok) return setError(result.error)
      setList((l) => [...l, result.value])
      setUrl("")
      setError(null)
      toast.success(`Subscribed to “${result.value.name}” · ${result.value.eventCount} events`)
    })
  }

  async function act(sub: Subscription, run: () => Promise<{ ok: true; value: Subscription } | { ok: false; error: string }>, done?: string) {
    setBusyId(sub.id)
    try {
      const result = await run()
      if (!result.ok) return void toast.error(result.error)
      replace(result.value)
      if (result.value.lastError) toast.error(result.value.lastError)
      else if (done) toast.success(done)
    } finally {
      setBusyId(null)
    }
  }

  function remove() {
    const sub = removing
    if (!sub) return
    startRemove(async () => {
      const result = await safeAction(() => removeCalendarSubscription({ id: sub.id }))
      if (!result.ok) return void toast.error(result.error)
      setList((l) => l.filter((x) => x.id !== sub.id))
      setRemoving(null)
      toast.success(`“${sub.name}” and its events removed`)
    })
  }

  return (
    <Dialog>
      <DialogTrigger render={<Button variant="outline" size="lg" />}>
        <CalendarPlus />
        <span className="max-lg:sr-only">Calendars</span>
      </DialogTrigger>
      <DialogContent className="glass glass-menu max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-card-title">Subscribed calendars</DialogTitle>
          <DialogDescription>
            Add a calendar&apos;s ICS link (Shiftella, a university timetable, Google Calendar): its events show here and stay in sync
            every 15 minutes. Put shifts in <b>Work</b>: that&apos;s how the bots know a work day.
          </DialogDescription>
        </DialogHeader>

        {list.length > 0 && (
          <ul className="motion-list grid gap-2" aria-label="Subscribed calendars">
            {list.map((sub) => {
              const busy = busyId === sub.id
              return (
                <li key={sub.id} className={cn("grid gap-2 rounded-xl bg-field p-3", !sub.enabled && "opacity-70")}>
                  <div className="flex min-w-0 items-start gap-2">
                    <span className={cn("mt-1.5 size-2.5 shrink-0 rounded-full", categoryInfo[sub.category].dot)} aria-hidden />
                    <div className="grid min-w-0 flex-1 gap-0.5">
                      <span className="text-body-strong truncate">{sub.name}</span>
                      <span className="text-caption truncate font-mono text-muted-foreground">{sub.link}</span>
                      <span className={cn("text-caption", sub.lastError ? "text-destructive" : "text-muted-foreground")}>
                        {!sub.enabled ? "Paused" : sub.lastError ? sub.lastError : `${sub.eventCount} events · ${ago(sub.lastSyncedAt)}`}
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <label className="sr-only" htmlFor={`sub-cat-${sub.id}`}>
                      Category for {sub.name}
                    </label>
                    <select
                      id={`sub-cat-${sub.id}`}
                      value={sub.category}
                      disabled={busy}
                      onChange={(e) => void act(sub, () => updateCalendarSubscription({ id: sub.id, category: e.target.value }), "Category changed")}
                      className={cn(selectClass, "h-11 md:h-8")}
                    >
                      {calendarCategories.map((c) => (
                        <option key={c} value={c}>
                          {categoryInfo[c].label}
                        </option>
                      ))}
                    </select>
                    <Button
                      type="button"
                      variant="ghost"
                      className="h-11 md:h-8"
                      disabled={busy || !sub.enabled}
                      onClick={() => void act(sub, () => syncCalendarSubscription({ id: sub.id }), "Synced")}
                    >
                      {busy ? <Loader2Icon className="animate-spin" /> : <Refresh />}
                      Sync now
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      className="h-11 md:h-8"
                      disabled={busy}
                      onClick={() =>
                        void act(sub, () => updateCalendarSubscription({ id: sub.id, enabled: !sub.enabled }), sub.enabled ? "Paused" : "Resumed")
                      }
                    >
                      {sub.enabled ? <Pause /> : <Play />}
                      {sub.enabled ? "Pause" : "Resume"}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="ml-auto size-11 text-muted-foreground hover:text-destructive md:size-8"
                      disabled={busy}
                      onClick={() => setRemoving(sub)}
                      aria-label={`Remove ${sub.name}`}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}

        <form onSubmit={add} className="grid gap-2 border-t border-hairline pt-3" aria-label="Add a calendar">
          <label htmlFor="sub-url" className="text-meta text-muted-foreground">
            Calendar link (https:// or webcal://)
          </label>
          <Input
            id="sub-url"
            value={url}
            onChange={(e) => {
              setUrl(e.target.value)
              setError(null)
            }}
            placeholder="https://…/calendar-feed?token=…"
            autoComplete="off"
            inputMode="url"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "sub-error" : "sub-hint"}
            className="h-11 md:h-9"
          />
          <p id="sub-hint" className="text-caption text-muted-foreground">
            In Shiftella: Settings → Calendar → copy the link. The link stays private: only its address is shown here.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="sub-category" className="text-meta text-muted-foreground">
              Events go in
            </label>
            <select id="sub-category" value={category} onChange={(e) => setCategory(e.target.value as CalendarCategory)} className={cn(selectClass, "h-11 md:h-9")}>
              {calendarCategories.map((c) => (
                <option key={c} value={c}>
                  {categoryInfo[c].label}
                </option>
              ))}
            </select>
            <Button type="submit" className="ml-auto h-11 md:h-9" disabled={adding}>
              {adding ? <Loader2Icon className="animate-spin" /> : <Plus />}
              {adding ? "Reading the calendar…" : "Add calendar"}
            </Button>
          </div>
          {error && (
            <p id="sub-error" role="alert" className="text-caption text-destructive">
              {error}
            </p>
          )}
        </form>

        <AlertDialog open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)} busy={removePending}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Remove “{removing?.name}”?</AlertDialogTitle>
              <AlertDialogDescription>
                Its {removing?.eventCount ?? 0} events leave this calendar. Nothing changes in the calendar it comes from.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep it</AlertDialogCancel>
              <AlertDialogConfirm busyLabel="Removing…" onClick={remove}>
                Remove
              </AlertDialogConfirm>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  )
}
