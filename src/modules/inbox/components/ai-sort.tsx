"use client"

import { useState, useTransition } from "react"
import { toast } from "sonner"
import { fieldClass } from "@/components/editor-fields"
import { LinkIcon, Loader2Icon, Sparkle, WarningCircle } from "@/components/icons"
import { Sheet } from "@/components/sheet"
import { Button } from "@/components/ui/button"
import { safeAction } from "@/lib/optimistic"
import { cn } from "@/lib/utils"
import { composeText, destinationLabels, fallbackTitle, sortDestinations, type SortDestination, type SortProposal } from "../lib/ai-sort"
import { hostOf } from "../lib/extract"
import { outcomeModules, type InboxItem, type ProcessDetails } from "../schema"
import { applyInboxSort, suggestInboxSort, undoInboxSort } from "../server-actions"

// "Sort with AI": Claude suggests where each of the oldest unprocessed items
// goes (one request); the owner changes, unticks or accepts each suggestion in
// a review sheet, and only "File selected" processes anything, through the
// same `process` action as the buttons on the card.

type Row = {
  selected: boolean
  destination: SortDestination
  title: string
  date: string
  time: string
  listId: string
  projectId: string
  error: string | null
}

const checkbox = "mt-1 size-4 shrink-0 accent-[var(--color-accent-600)]"
const control = cn(fieldClass, "h-11 md:h-8 dark:[color-scheme:dark]")

export function SortWithAIButton({ items, className }: { items: InboxItem[]; className?: string }) {
  const [loading, setLoading] = useState(false)
  const [proposal, setProposal] = useState<SortProposal | null>(null)

  async function ask() {
    setLoading(true)
    const result = await suggestInboxSort().catch(() => ({ ok: false as const, code: "failed" as const, error: "Couldn't reach the server. Check your connection." }))
    setLoading(false)
    if (!result.ok) {
      const title = result.code === "monthly_limit" ? "AI budget used up" : result.code === "ai_disabled" ? "AI is off" : "Couldn't sort with AI"
      toast.error(title, { description: result.error })
      return
    }
    if (result.value.suggestions.length === 0) {
      toast.error("Couldn't sort with AI", { description: "Claude had no usable suggestions this time. Try again, or sort by hand." })
      return
    }
    setProposal(result.value)
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="lg"
        onClick={() => void ask()}
        disabled={loading}
        className={cn("h-9 max-md:h-10", className)}
        aria-busy={loading}
      >
        {loading ? <Loader2Icon className="animate-spin" /> : <Sparkle className="text-text-accent" />}
        {loading ? "Sorting…" : "Sort with AI"}
      </Button>
      <Sheet
        open={proposal !== null}
        onOpenChange={(open) => !open && setProposal(null)}
        title="Sort with AI"
        description="Claude's suggestions. Change or untick anything; nothing is filed until you press File."
        className="sm:max-w-2xl"
      >
        {proposal && <Review key={proposal.itemIds.join()} proposal={proposal} items={items} onDone={() => setProposal(null)} />}
      </Sheet>
    </>
  )
}

function initialRows(proposal: SortProposal, items: Map<string, InboxItem>): Record<string, Row> {
  const bySuggestion = new Map(proposal.suggestions.map((s) => [s.itemId, s]))
  const rows: Record<string, Row> = {}
  for (const id of proposal.itemIds) {
    const item = items.get(id)
    if (!item) continue
    const s = bySuggestion.get(id)
    rows[id] = {
      selected: Boolean(s && s.destination !== "keep"),
      destination: s?.destination ?? "keep",
      title: s?.title ?? fallbackTitle(item),
      date: s?.date ?? "",
      time: s?.time ?? "",
      listId: s?.listId ?? "",
      projectId: s?.projectId ?? "",
      error: null,
    }
  }
  return rows
}

function Review({ proposal, items, onDone }: { proposal: SortProposal; items: InboxItem[]; onDone: () => void }) {
  const byId = new Map(items.map((i) => [i.id, i]))
  const [rows, setRows] = useState(() => initialRows(proposal, byId))
  const [pending, start] = useTransition()
  const ids = proposal.itemIds.filter((id) => rows[id] && byId.has(id))
  const picked = ids.filter((id) => rows[id]!.selected && rows[id]!.destination !== "keep")
  const kept = ids.length - picked.length

  const update = (id: string, patch: Partial<Row>) => setRows((prev) => ({ ...prev, [id]: { ...prev[id]!, ...patch, error: null } }))

  function file() {
    const payload = picked.map((id) => {
      const row = rows[id]!
      const item = byId.get(id)!
      const as = row.destination as Exclude<SortDestination, "keep">
      const details: ProcessDetails = {}
      if ((as === "task" || as === "event") && row.date) {
        details.date = row.date
        if (row.time) details.time = row.time
      }
      if (as === "task" && row.listId) details.listId = row.listId
      if (as === "task" && row.projectId) details.projectId = row.projectId
      return { id, as, text: composeText(item.text, row.title, as), details }
    })
    start(async () => {
      const result = await applyInboxSort({ items: payload }).catch(() => ({ ok: false as const, error: "Couldn't reach the server. Check your connection." }))
      if (!result.ok) {
        toast.error(result.error)
        return
      }
      const done = result.value.filter((r) => r.ok)
      const failed = result.value.filter((r) => !r.ok)
      if (done.length) {
        const places = [...new Set(done.map((r) => (r.ok ? outcomeModules[r.result.outcome].name : "")))].join(", ")
        const doneIds = done.map((r) => r.id)
        toast.success(`Filed ${done.length} item${done.length === 1 ? "" : "s"}`, {
          description: `To ${places}.`,
          action: {
            label: "Undo",
            onClick: () => void safeAction(() => undoInboxSort({ ids: doneIds })).then((r) => (r.ok ? toast.success("Back in the inbox") : toast.error(r.error))),
          },
        })
      }
      if (failed.length === 0) {
        onDone()
        return
      }
      // Keep the sheet open on what didn't go through, with the reason on each row.
      setRows((prev) => {
        const next = { ...prev }
        for (const r of result.value) {
          if (r.ok) delete next[r.id]
          else next[r.id] = { ...next[r.id]!, error: r.error }
        }
        return next
      })
      toast.error(`${failed.length} item${failed.length === 1 ? "" : "s"} weren't filed`, { description: "See the reason on each one." })
    })
  }

  return (
    <>
      {/* The body scrolls, not the sheet: the sheet's glass edge is drawn by a pseudo-element that would scroll away. */}
      <div className="relative flex max-h-[calc(100svh-13rem)] flex-col gap-3 overflow-y-auto overscroll-contain p-4 max-sm:max-h-[calc(92svh-12rem)]">
        <p className="text-meta text-muted-foreground tabular-nums" aria-live="polite">
          {ids.length} item{ids.length === 1 ? "" : "s"} · {picked.length} to file · {kept} stay in the inbox
          {proposal.remaining > 0 && ` · ${proposal.remaining} newer left for the next round`}
        </p>
        {/* shrink-0: a clipped (overflow-hidden) list would otherwise be squeezed to fit instead of scrolling. */}
        <ul className="motion-list glass shrink-0 divide-y divide-hairline overflow-hidden rounded-xl">
          {ids.map((id) => (
            <ReviewRow key={id} item={byId.get(id)!} row={rows[id]!} proposal={proposal} onChange={(patch) => update(id, patch)} />
          ))}
        </ul>
        <p className="text-caption text-muted-foreground">Suggestions can be wrong; check dates before you file. Filed items can be put back from Processed.</p>
      </div>
      <div className="flex flex-col-reverse gap-2 border-t border-hairline p-4 sm:flex-row sm:items-center sm:justify-end">
        <Button variant="ghost" size="lg" className="h-11 md:h-9" onClick={onDone}>
          Cancel
        </Button>
        <Button size="lg" className="h-11 md:h-9" onClick={file} disabled={picked.length === 0 || pending}>
          {pending ? <Loader2Icon className="animate-spin" /> : null}
          {pending ? "Filing…" : picked.length ? `File ${picked.length} selected` : "Nothing selected"}
        </Button>
      </div>
    </>
  )
}

function ReviewRow({
  item,
  row,
  proposal,
  onChange,
}: {
  item: InboxItem
  row: Row
  proposal: SortProposal
  onChange: (patch: Partial<Row>) => void
}) {
  const base = `sort-${item.id}`
  const keep = row.destination === "keep"
  const dated = row.destination === "task" || row.destination === "event"
  const original = item.text.trim() || (item.url ? hostOf(item.url) : "")
  return (
    <li className={cn("flex items-start gap-3 px-3 py-3", (!row.selected || keep) && "bg-track/40")}>
      <input
        id={`${base}-on`}
        type="checkbox"
        checked={row.selected && !keep}
        disabled={keep}
        onChange={(e) => onChange({ selected: e.target.checked })}
        aria-label={`File “${original.slice(0, 60)}”`}
        className={checkbox}
      />
      <div className="grid min-w-0 flex-1 gap-2">
        <p className="text-caption flex min-w-0 items-center gap-1.5 text-muted-foreground">
          <span className="line-clamp-2 min-w-0 whitespace-pre-line">{original}</span>
          {item.url && item.text.trim() && (
            <span className="flex shrink-0 items-center gap-1 text-text-accent">
              <LinkIcon className="size-3" />
              {hostOf(item.url)}
            </span>
          )}
        </p>
        <div className="grid gap-2 sm:grid-cols-[9.5rem_1fr]">
          <label htmlFor={`${base}-as`} className="sr-only">
            Where it goes
          </label>
          <select
            id={`${base}-as`}
            value={row.destination}
            onChange={(e) => {
              const destination = e.target.value as SortDestination
              onChange({ destination, selected: destination !== "keep" })
            }}
            className={control}
          >
            {sortDestinations.map((d) => (
              <option key={d} value={d} disabled={d === "link" && !item.url}>
                {destinationLabels[d]}
              </option>
            ))}
          </select>
          <label htmlFor={`${base}-title`} className="sr-only">
            Title
          </label>
          <input
            id={`${base}-title`}
            value={row.destination === "link" ? "" : row.title}
            onChange={(e) => onChange({ title: e.target.value })}
            disabled={keep || row.destination === "link"}
            placeholder={row.destination === "link" ? "Title comes from the page" : keep ? "" : "Title"}
            maxLength={200}
            autoComplete="off"
            className={cn(control, "disabled:opacity-60")}
          />
        </div>
        {dated && (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <label className="grid gap-1">
              <span className="text-caption text-muted-foreground">{row.destination === "event" ? "Day" : "Due"}</span>
              <input type="date" value={row.date} onChange={(e) => onChange({ date: e.target.value, ...(!e.target.value && { time: "" }) })} className={control} />
            </label>
            <label className="grid gap-1">
              <span className="text-caption text-muted-foreground">Time</span>
              <input type="time" value={row.time} disabled={!row.date} onChange={(e) => onChange({ time: e.target.value })} className={cn(control, "disabled:opacity-60")} />
            </label>
            {row.destination === "task" && (
              <>
                <label className="grid gap-1">
                  <span className="text-caption text-muted-foreground">List</span>
                  <select value={row.listId} onChange={(e) => onChange({ listId: e.target.value })} className={control}>
                    <option value="">No list</option>
                    {proposal.lists.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="grid gap-1">
                  <span className="text-caption text-muted-foreground">Project</span>
                  <select value={row.projectId} onChange={(e) => onChange({ projectId: e.target.value })} className={control}>
                    <option value="">No project</option>
                    {proposal.projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
            {row.destination === "event" && !row.date && (
              <p className="text-caption col-span-2 self-end text-muted-foreground">No day: the event lands today unless the title names one.</p>
            )}
          </div>
        )}
        {row.error && (
          <p role="alert" className="text-caption flex items-start gap-1.5 text-destructive">
            <WarningCircle className="mt-px size-3.5 shrink-0" />
            {row.error}
          </p>
        )}
      </div>
    </li>
  )
}
