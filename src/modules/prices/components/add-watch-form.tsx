"use client"

import { useEffect, useRef, useState, useTransition, type FormEvent } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Loader2Icon, Plus } from "@/components/icons"
import { Button } from "@/components/ui/button"
import { safeAction } from "@/lib/optimistic"
import { parseAmount } from "@/modules/budget/lib/money"
import type { AlertMode } from "../schema"
import { addWatch } from "../server-actions"
import { AlertModePicker } from "./alert-mode-picker"

/** Paste a product link, pick when to hear about it, Watch. The first check runs on the server right away. */
export function AddWatchForm({ asked, autoFocus, full }: { asked: boolean; autoFocus?: boolean; full: boolean }) {
  const router = useRouter()
  const input = useRef<HTMLInputElement>(null)
  const [url, setUrl] = useState("")
  const [mode, setMode] = useState<AlertMode>("drop")
  const [target, setTarget] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  // Focus per visit (bfcacheId) and per ?add=1 ("Watch a price" in the + menu),
  // not per mount: the page stays alive, so coming back to it, or asking again
  // while it was showing, left the field unfocused.
  const visit = `${router.bfcacheId}|${asked}`
  useEffect(() => {
    if (!asked && !autoFocus) return
    input.current?.focus()
    // Drop ?add so the next "Watch a price" changes the address again (and a reload doesn't count as asking).
    if (asked) router.replace("/app/prices", { scroll: false })
    // Run when the visit changes, not on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visit])

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!url.trim()) {
      setError("Paste the product's link first, e.g. https://www.datart.cz/…")
      return input.current?.focus()
    }
    const parsed = mode === "target" ? parseAmount(target) : null
    if (mode === "target" && (!parsed || parsed.minor <= 0)) return setError("Enter the target price as a number, e.g. 7500.")
    setError(null)
    start(async () => {
      const result = await safeAction(() => addWatch({ url: url.trim(), alertMode: mode, targetMinor: parsed?.minor ?? null }))
      if (!result.ok) return setError(result.error)
      const { watch, duplicate } = result.value
      setUrl("")
      setTarget("")
      const open = { label: "Open", onClick: () => router.push(`/app/prices/${watch.id}`) }
      if (duplicate) toast.info("Already watching it", { description: watch.title, action: open })
      else if (watch.status === "unavailable") toast.warning("Watching, but the price is unavailable", { description: watch.reasonLabel ?? undefined, action: open })
      else toast.success(watch.priceLabel ? `Watching · ${watch.priceLabel}` : "Watching", { description: watch.title, action: open })
    })
  }

  return (
    <form onSubmit={submit} noValidate className="glass grid gap-3 rounded-xl p-3 md:p-4" aria-label="Watch a price">
      <div className="flex gap-2">
        <label htmlFor="watch-url" className="sr-only">
          Product link
        </label>
        {/* w-0 + flex-1: an input's own 20-character width pushed a 375 px page wider. */}
        <input
          ref={input}
          id="watch-url"
          type="url"
          inputMode="url"
          autoComplete="off"
          value={url}
          onChange={(e) => {
            setUrl(e.target.value)
            if (error) setError(null)
          }}
          placeholder="Paste a product link, e.g. https://www.datart.cz/…"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "watch-error" : undefined}
          disabled={full}
          className="h-11 w-0 min-w-0 flex-1 rounded-lg border border-field-border bg-field px-3 text-base outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive md:h-9 md:text-sm"
        />
        <Button type="submit" size="lg" disabled={pending || full} className="h-11 max-sm:w-11 max-sm:px-0 md:h-9">
          {pending ? <Loader2Icon className="animate-spin" /> : <Plus />}
          <span className="hidden sm:inline">{pending ? "Checking…" : "Watch"}</span>
          <span className="sr-only sm:hidden">Watch</span>
        </Button>
      </div>
      <AlertModePicker mode={mode} onMode={setMode} target={target} onTarget={setTarget} idPrefix="add" />
      {error && (
        <p id="watch-error" role="alert" className="text-meta rounded-lg bg-error-surface px-3 py-2 text-destructive">
          {error}
        </p>
      )}
      {pending && (
        <p role="status" className="text-caption text-muted-foreground">
          Reading the price from the page…
        </p>
      )}
      {full && <p className="text-caption text-muted-foreground">That&apos;s the most watches there can be. Stop one to add another.</p>}
    </form>
  )
}
