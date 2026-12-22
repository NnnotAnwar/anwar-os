"use client"

import { useState, useTransition, type FormEvent } from "react"
import { Field, fieldClass } from "@/components/editor-fields"
import { Trash2 } from "@/components/icons"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { safeAction } from "@/lib/optimistic"
import { cn } from "@/lib/utils"
import { daysOf, formatDay } from "../lib/dates"
import { itemKindLabels, type PlanItem } from "../lib/itinerary"
import { tripItemKinds, type TripItemKind } from "../schema"
import { addItem, updateItem } from "../server-actions"
import { KindIcon } from "./kind-icon"

export type ItemEditor = { mode: "new"; day: string } | { mode: "edit"; item: PlanItem }

type Draft = {
  kind: TripItemKind
  title: string
  day: string
  startTime: string
  endsOn: string
  endTime: string
  address: string
  bookingRef: string
  url: string
  notes: string
}

const draftOf = (editor: ItemEditor): Draft =>
  editor.mode === "edit"
    ? {
        kind: editor.item.kind,
        title: editor.item.title,
        day: editor.item.day,
        startTime: editor.item.startTime ?? "",
        endsOn: editor.item.endsOn ?? "",
        endTime: editor.item.endTime ?? "",
        address: editor.item.address,
        bookingRef: editor.item.bookingRef,
        url: editor.item.url,
        notes: editor.item.notes,
      }
    : {
        kind: "activity",
        title: "",
        day: editor.day,
        startTime: "",
        endsOn: "",
        endTime: "",
        address: "",
        bookingRef: "",
        url: "",
        notes: "",
      }

const placeholders: Record<TripItemKind, string> = {
  transport: "e.g. Flight PRG → LIS",
  stay: "e.g. Hotel Lisboa Plaza",
  activity: "e.g. Tram 28 and Alfama",
  other: "e.g. Pick up the rental car",
}

/** Add or change one item of the plan: a bottom sheet on phones. */
export function ItemDialog({
  tripId,
  startsOn,
  endsOn,
  editor,
  onClose,
  onDelete,
}: {
  tripId: string
  startsOn: string
  endsOn: string
  editor: ItemEditor | null
  onClose: () => void
  onDelete: (item: PlanItem) => void
}) {
  return (
    <Dialog open={editor !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="glass glass-menu max-h-[calc(100svh-2rem)] overflow-y-auto overscroll-contain sm:max-w-lg">
        {editor && (
          <ItemForm
            key={editor.mode === "edit" ? editor.item.id : `new:${editor.day}`}
            tripId={tripId}
            startsOn={startsOn}
            endsOn={endsOn}
            editor={editor}
            onClose={onClose}
            onDelete={onDelete}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function ItemForm({
  tripId,
  startsOn,
  endsOn,
  editor,
  onClose,
  onDelete,
}: {
  tripId: string
  startsOn: string
  endsOn: string
  editor: ItemEditor
  onClose: () => void
  onDelete: (item: PlanItem) => void
}) {
  const [d, setD] = useState<Draft>(() => draftOf(editor))
  const [multiDay, setMultiDay] = useState(Boolean(d.endsOn))
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setD((prev) => ({ ...prev, [key]: value }))
    setError(null)
  }
  // The trip's days, plus the item's own day if the trip has moved since.
  const days = [...new Set([...daysOf(startsOn, endsOn), d.day])].sort()

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!d.title.trim()) return setError("Say what it is, e.g. Flight to Lisbon.")
    const endsOnValue = multiDay && d.endsOn && d.endsOn !== d.day ? d.endsOn : null
    if (endsOnValue && endsOnValue < d.day) return setError("It can't end before the day it starts.")
    const fields = {
      kind: d.kind,
      title: d.title,
      day: d.day,
      startTime: d.startTime || null,
      endsOn: endsOnValue,
      endTime: d.endTime || null,
      address: d.address,
      bookingRef: d.bookingRef,
      url: d.url.trim() && !/^https?:\/\//i.test(d.url.trim()) ? `https://${d.url.trim()}` : d.url.trim(),
      notes: d.notes,
    }
    start(async () => {
      const result = editor.mode === "edit" ? await safeAction(() => updateItem({ id: editor.item.id, ...fields })) : await safeAction(() => addItem({ tripId, ...fields }))
      if (result.ok) onClose()
      else setError(result.error)
    })
  }

  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <DialogHeader>
        <DialogTitle className="text-card-title">{editor.mode === "edit" ? "Edit plan item" : "Add to the plan"}</DialogTitle>
      </DialogHeader>

      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Kind">
        {tripItemKinds.map((k) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={d.kind === k}
            onClick={() => set("kind", k)}
            className={cn(
              "text-small flex h-11 items-center gap-1.5 rounded-lg border px-3 outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 md:h-9",
              d.kind === k ? "border-primary bg-primary text-primary-foreground" : "border-field-border bg-field text-muted-foreground hover:text-foreground",
            )}
          >
            <KindIcon kind={k} className="size-4" />
            {itemKindLabels[k]}
          </button>
        ))}
      </div>

      <Field label="What">
        {(id) => (
          <Input
            id={id}
            value={d.title}
            onChange={(e) => set("title", e.target.value)}
            placeholder={placeholders[d.kind]}
            maxLength={200}
            autoComplete="off"
            className="h-11 text-base md:h-9 md:text-sm"
          />
        )}
      </Field>

      <div className="grid grid-cols-2 gap-3">
        <Field label={d.kind === "stay" ? "Check-in day" : "Day"} className="col-span-2 sm:col-span-1">
          {(id) => (
            <select id={id} value={d.day} onChange={(e) => set("day", e.target.value)} className={cn(fieldClass, "h-11 md:h-9 dark:[color-scheme:dark]")}>
              {days.map((day) => (
                <option key={day} value={day}>
                  {formatDay(day)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label={d.kind === "stay" ? "Check-in" : "From"}>
          {(id) => (
            <input
              id={id}
              type="time"
              value={d.startTime}
              onChange={(e) => set("startTime", e.target.value)}
              className={cn(fieldClass, "h-11 min-w-0 tabular-nums md:h-9 dark:[color-scheme:dark]")}
            />
          )}
        </Field>
        <Field label={d.kind === "stay" ? "Check-out" : "Until"} className="max-sm:col-start-2">
          {(id) => (
            <input
              id={id}
              type="time"
              value={d.endTime}
              onChange={(e) => set("endTime", e.target.value)}
              className={cn(fieldClass, "h-11 min-w-0 tabular-nums md:h-9 dark:[color-scheme:dark]")}
            />
          )}
        </Field>
      </div>

      <label className="flex min-h-11 items-center gap-2.5 md:min-h-9">
        <input
          type="checkbox"
          checked={multiDay}
          onChange={(e) => {
            setMultiDay(e.target.checked)
            if (e.target.checked && !d.endsOn) set("endsOn", days[days.indexOf(d.day) + 1] ?? d.day)
          }}
          className="size-5 accent-[var(--color-accent-500)]"
        />
        <span className="text-body">{d.kind === "stay" ? "Several nights" : "Ends on another day"}</span>
      </label>
      {multiDay && (
        <Field label={d.kind === "stay" ? "Check-out day" : "Ends on"}>
          {(id) => (
            <input
              id={id}
              type="date"
              value={d.endsOn}
              min={d.day}
              onChange={(e) => set("endsOn", e.target.value)}
              className={cn(fieldClass, "h-11 tabular-nums md:h-9 dark:[color-scheme:dark]")}
            />
          )}
        </Field>
      )}

      <Field label="Address (optional)">
        {(id) => (
          <Input
            id={id}
            value={d.address}
            onChange={(e) => set("address", e.target.value)}
            maxLength={300}
            autoComplete="off"
            className="h-11 text-base md:h-9 md:text-sm"
          />
        )}
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Booking reference (optional)">
          {(id) => (
            <Input
              id={id}
              value={d.bookingRef}
              onChange={(e) => set("bookingRef", e.target.value)}
              maxLength={100}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              placeholder="e.g. X7K2PQ"
              className="h-11 font-mono text-base md:h-9 md:text-sm"
            />
          )}
        </Field>
        <Field label="Link (optional)">
          {(id) => (
            <Input
              id={id}
              type="url"
              inputMode="url"
              value={d.url}
              onChange={(e) => set("url", e.target.value)}
              maxLength={2000}
              autoComplete="off"
              placeholder="https://"
              className="h-11 text-base md:h-9 md:text-sm"
            />
          )}
        </Field>
      </div>
      <Field label="Notes (optional)">
        {(id) => (
          <textarea
            id={id}
            value={d.notes}
            onChange={(e) => set("notes", e.target.value)}
            maxLength={2000}
            rows={2}
            className={cn(fieldClass, "field-sizing-content h-auto min-h-16 resize-none py-2 text-base leading-6 md:text-sm")}
          />
        )}
      </Field>

      {error && (
        <p role="alert" className="text-caption rounded-lg bg-error-surface px-2 py-1.5 text-destructive">
          {error}
        </p>
      )}

      <DialogFooter className="items-center">
        {editor.mode === "edit" && (
          <Button type="button" variant="ghost" className="mr-auto h-11 text-destructive md:h-9" onClick={() => onDelete(editor.item)}>
            <Trash2 />
            Delete
          </Button>
        )}
        <Button type="submit" className="h-11 md:h-9" disabled={pending}>
          {editor.mode === "edit" ? "Save" : "Add"}
        </Button>
      </DialogFooter>
    </form>
  )
}
