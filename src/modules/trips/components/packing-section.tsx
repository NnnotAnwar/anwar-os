"use client"

import { useEffect, useState, useTransition, type FormEvent } from "react"
import { toast } from "sonner"
import { Backpack, Check, ListChecks, Plus, RotateCcw, Trash2, X } from "@/components/icons"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { safeAction } from "@/lib/optimistic"
import { removeWithUndo } from "@/lib/undo-toast"
import { useCloseOnHide } from "@/lib/use-close-on-hide"
import { cn } from "@/lib/utils"
import { MAX_ITEM_CHARS, packingProgress, parseItems } from "../lib/packing"
import type { PackingItem, PackingTemplate } from "../schema"
import { addPacking, applyTemplate, deletePacking, deleteTemplate, listTemplates, resetPacking, saveTemplate, setPacked } from "../server-actions"
import { Meter, Section } from "./bits"

/**
 * The packing list: tick things off as they go in the bag (one tap, saved at
 * once), add a line or paste a list, start from a template (Weekend, Beach,
 * Winter, or one saved from an earlier trip).
 */
export function PackingSection({ tripId, items }: { tripId: string; items: PackingItem[] }) {
  // Ticks show at once; the server's list wins once it comes back.
  const [ticks, setTicks] = useState<Map<string, boolean>>(new Map())
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  const [text, setText] = useState("")
  const [templates, setTemplates] = useState(false)
  useCloseOnHide(templates, () => setTemplates(false))
  const [pending, start] = useTransition()
  const shown = items.filter((i) => !hidden.has(i.id)).map((i) => ({ ...i, checked: ticks.get(i.id) ?? i.checked }))
  const progress = packingProgress(shown)

  // A fresh list from the server replaces the optimistic ticks.
  const [synced, setSynced] = useState(items)
  if (synced !== items) {
    setSynced(items)
    setTicks(new Map())
  }

  function toggle(item: PackingItem) {
    const checked = !(ticks.get(item.id) ?? item.checked)
    setTicks((m) => new Map(m).set(item.id, checked))
    start(async () => {
      const result = await safeAction(() => setPacked({ itemId: item.id, checked }))
      if (!result.ok) {
        setTicks((m) => new Map(m).set(item.id, !checked))
        toast.error(result.error)
      }
    })
  }

  function add(e: FormEvent) {
    e.preventDefault()
    const lines = parseItems(text)
    if (!lines.length) return
    start(async () => {
      const result = await safeAction(() => addPacking({ id: tripId, items: lines }))
      if (!result.ok) return void toast.error(result.error)
      setText("")
    })
  }

  function remove(item: PackingItem) {
    removeWithUndo({
      message: `“${item.text}” removed`,
      hide: () => setHidden((s) => new Set(s).add(item.id)),
      restore: () =>
        setHidden((s) => {
          const next = new Set(s)
          next.delete(item.id)
          return next
        }),
      commit: () => deletePacking({ itemId: item.id }),
    })
  }

  function untickAll() {
    start(async () => {
      const result = await safeAction(() => resetPacking({ id: tripId }))
      if (!result.ok) toast.error(result.error)
      else toast.success("Everything unticked: pack again for the way back")
    })
  }

  return (
    <Section
      id="packing"
      title="Packing"
      icon={Backpack}
      aside={
        <Button type="button" variant="ghost" className="h-11 md:h-9" onClick={() => setTemplates(true)}>
          <ListChecks />
          Templates
        </Button>
      }
    >
      {shown.length > 0 ? (
        <div className="grid gap-1.5">
          <div className="flex items-baseline justify-between gap-2">
            <p className="text-meta tabular-nums">{progress.packed === progress.total ? "All packed 🎉" : `${progress.packed} of ${progress.total} packed`}</p>
            {progress.packed > 0 && (
              <Button type="button" variant="link" className="h-11 p-0 text-[13px] text-muted-foreground md:h-auto" onClick={untickAll} disabled={pending}>
                <RotateCcw className="size-3.5" />
                Untick all
              </Button>
            )}
          </div>
          <Meter value={progress.packed} max={progress.total} label="Packed" />
        </div>
      ) : (
        <div className="grid gap-2">
          <p className="text-meta text-muted-foreground">Start from a template, or add things one per line.</p>
          <Button type="button" variant="outline" className="h-11 justify-self-start md:h-9" onClick={() => setTemplates(true)}>
            <ListChecks />
            Start from a template
          </Button>
        </div>
      )}

      {shown.length > 0 && (
        <ul className="grid gap-0.5" aria-label="Packing list">
          {shown.map((item) => (
            <li key={item.id} className="flex items-center gap-1 rounded-lg hover:bg-track">
              <button
                type="button"
                role="checkbox"
                aria-checked={item.checked}
                onClick={() => toggle(item)}
                className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-lg px-2 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-9"
              >
                <span
                  aria-hidden
                  className={cn(
                    "flex size-5 shrink-0 items-center justify-center rounded-md border transition-colors",
                    item.checked ? "border-primary bg-primary text-primary-foreground" : "border-field-border bg-field",
                  )}
                >
                  {item.checked && <Check className="size-3.5" />}
                </span>
                <span className={cn("text-body min-w-0 flex-1 break-words", item.checked && "text-muted-foreground line-through")}>{item.text}</span>
              </button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-11 shrink-0 text-muted-foreground md:size-8"
                onClick={() => remove(item)}
                aria-label={`Remove ${item.text}`}
              >
                <X />
              </Button>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={add} className="flex gap-2">
        <label htmlFor="packing-add" className="sr-only">
          Add to the packing list
        </label>
        <Input
          id="packing-add"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => {
            // A pasted list (several lines) is added as it is.
            const pasted = e.clipboardData.getData("text")
            if (!pasted.includes("\n")) return
            e.preventDefault()
            const lines = parseItems(pasted)
            if (!lines.length) return
            start(async () => {
              const result = await safeAction(() => addPacking({ id: tripId, items: lines }))
              // The pasted text never reached the field: keep it there to try again.
              if (!result.ok) {
                setText(pasted)
                toast.error(result.error)
              }
            })
          }}
          maxLength={MAX_ITEM_CHARS}
          placeholder="e.g. Adapter plug"
          autoComplete="off"
          enterKeyHint="done"
          className="h-11 flex-1 text-base md:h-9 md:text-sm"
        />
        <Button type="submit" variant="outline" className="h-11 md:h-9" disabled={pending || !text.trim()}>
          <Plus />
          Add
        </Button>
      </form>

      <TemplatesDialog open={templates} onClose={() => setTemplates(false)} tripId={tripId} hasItems={shown.length > 0} />
    </Section>
  )
}

function TemplatesDialog({ open, onClose, tripId, hasItems }: { open: boolean; onClose: () => void; tripId: string; hasItems: boolean }) {
  const [list, setList] = useState<PackingTemplate[] | null>(null)
  const [name, setName] = useState("")
  const [pending, start] = useTransition()

  useEffect(() => {
    if (!open) return
    let live = true
    void safeAction(() => listTemplates()).then((result) => {
      if (!live) return
      if (result.ok) setList(result.value)
      else toast.error(result.error)
    })
    return () => {
      live = false
    }
  }, [open])

  function apply(template: PackingTemplate) {
    start(async () => {
      const result = await safeAction(() => applyTemplate({
        id: tripId,
        template: template.ref,
      }))
      if (!result.ok) return void toast.error(result.error)
      toast.success(result.value.added ? `${template.name}: ${result.value.added} added` : `Everything from ${template.name} is already on the list`)
      onClose()
    })
  }

  function save(e: FormEvent) {
    e.preventDefault()
    if (!name.trim()) return
    start(async () => {
      const result = await safeAction(() => saveTemplate({ id: tripId, name }))
      if (!result.ok) return void toast.error(result.error)
      toast.success(`Saved as “${result.value.name}”`)
      setName("")
      const fresh = await safeAction(() => listTemplates())
      if (fresh.ok) setList(fresh.value)
    })
  }

  function drop(template: PackingTemplate) {
    start(async () => {
      const result = await safeAction(() => deleteTemplate({ templateId: template.ref }))
      if (!result.ok) return void toast.error(result.error)
      setList((l) => l?.filter((t) => t.ref !== template.ref) ?? null)
      toast.success(`Template “${template.name}” deleted`)
    })
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="glass glass-menu grid max-h-[85svh] grid-rows-[auto_minmax(0,1fr)_auto] gap-3 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Packing templates</DialogTitle>
          <DialogDescription>Copy one into this list; things already on it are skipped.</DialogDescription>
        </DialogHeader>
        <ul className="grid min-h-0 content-start gap-1 overflow-y-auto" aria-busy={pending}>
          {list === null && <li className="text-meta text-muted-foreground">Loading…</li>}
          {list?.map((t) => (
            <li key={t.ref} className="flex items-center gap-1 rounded-lg bg-field pr-1">
              <button
                type="button"
                onClick={() => apply(t)}
                disabled={pending}
                className="press flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-lg px-3 py-2 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <span className="grid min-w-0 flex-1">
                  <span className="text-body-strong truncate">{t.name}</span>
                  <span className="text-caption truncate text-muted-foreground">
                    {t.items.length} items · {t.items.slice(0, 4).join(", ")}
                    {t.items.length > 4 ? "…" : ""}
                  </span>
                </span>
                <Plus className="size-4 shrink-0 text-text-accent" />
              </button>
              {!t.builtin && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-11 shrink-0 text-muted-foreground md:size-9"
                  onClick={() => drop(t)}
                  aria-label={`Delete the template ${t.name}`}
                >
                  <Trash2 />
                </Button>
              )}
            </li>
          ))}
        </ul>
        {hasItems && (
          <form onSubmit={save} className="grid gap-1.5 border-t border-hairline pt-3">
            <label htmlFor="template-name" className="text-small text-muted-foreground">
              Save this list as a template
            </label>
            <div className="flex gap-2">
              <Input
                id="template-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={60}
                placeholder="e.g. City break"
                autoComplete="off"
                className="h-11 flex-1 text-base md:h-9 md:text-sm"
              />
              <Button type="submit" variant="outline" className="h-11 md:h-9" disabled={pending || !name.trim()}>
                Save
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
