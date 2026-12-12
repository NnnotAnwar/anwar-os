"use client"

import { useState, useTransition, type ComponentType } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { NAV_BACK, NAV_FORWARD } from "@/components/motion"
import { Lightbulb, LinkIcon, NotebookPen, TrayArrowDown } from "@/components/icons"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { saveCapture } from "@/core/capture-actions"
import { bodyFor, captureDestinations, inboxText, titleFor, type CaptureDestinationId, type CaptureDraft } from "@/core/capture"
import { captureOrQueue } from "@/lib/offline/client"
import { cn } from "@/lib/utils"
import { prepareCaptureUrl } from "./capture-url"

const icons: Record<CaptureDestinationId, ComponentType<{ className?: string }>> = {
  inbox: TrayArrowDown,
  note: NotebookPen,
  link: LinkIcon,
  idea: Lightbulb,
}

const placeholders: Record<CaptureDestinationId, string> = {
  inbox: "Optional",
  note: "From the first line if empty",
  link: "Fetched from the page if empty",
  idea: "What's the idea?",
}

/**
 * The capture screen's form: pick a destination (Inbox by default), check the
 * prefilled fields, save. One tap for the common case; ⌘/Ctrl+Enter saves too.
 */
export function CaptureForm({ initial, shared }: { initial: CaptureDraft; shared: boolean }) {
  const router = useRouter()
  const [destination, setDestination] = useState<CaptureDestinationId>(captureDestinations[0].id)
  const [draft, setDraft] = useState(initial)
  const [error, setError] = useState<string>()
  const [urlError, setUrlError] = useState<string>()
  const [pending, startTransition] = useTransition()
  const current = captureDestinations.find((d) => d.id === destination)!

  function update(field: keyof CaptureDraft, value: string) {
    setDraft((d) => ({ ...d, [field]: value }))
    setError(undefined)
    if (field === "url") setUrlError(undefined)
  }

  function save() {
    if (!draft.title.trim() && !draft.text.trim() && !draft.url.trim()) return setError("Write something or paste a link first.")
    // "example.com" is saved as https://example.com/; what isn't an address is flagged on the field.
    const link = prepareCaptureUrl(draft.url)
    if (!link.ok) {
      setUrlError(link.error)
      document.getElementById("capture-url")?.focus()
      return
    }
    const ready = { ...draft, url: link.url }
    setDraft(ready)
    startTransition(async () => {
      if (destination === "inbox" || destination === "note") return saveOrQueue(destination, ready)
      try {
        if (!navigator.onLine) throw new Error("offline")
        const result = await saveCapture(destination, ready, shared)
        if (!result.ok) return setError(result.error)
        toast.success(result.message)
        router.push(result.href, { transitionTypes: NAV_FORWARD })
      } catch {
        setError(`${current.label}s need a connection. Save it to Inbox for now and sort it later.`)
      }
    })
  }

  /** Inbox and Note also work offline: the capture waits on this device (src/lib/offline). */
  async function saveOrQueue(to: "inbox" | "note", draft: CaptureDraft) {
    const outcome = await captureOrQueue({
      kind: to,
      payload:
        to === "inbox"
          ? { text: inboxText(draft), url: draft.url.trim() || null, source: shared ? "share" : "app" }
          : { title: titleFor(draft), body: bodyFor(draft) },
      save: async (id) => {
        const result = await saveCapture(to, draft, shared, id)
        return result.ok ? { ok: true as const, value: result } : result
      },
    })
    if (outcome.status === "error") return setError(outcome.error)
    if (outcome.status === "queued") {
      toast.success("Saved on this device", { description: `It goes to ${current.label} when you're back online.` })
      setDraft({ title: "", text: "", url: "" })
      return
    }
    toast.success(outcome.value?.message ?? `Saved to ${current.label}.`)
    const href = outcome.value?.href ?? (to === "note" ? `/app/notes/${outcome.id}` : "/app/inbox")
    router.push(href, { transitionTypes: NAV_FORWARD })
  }

  return (
    <form
      className="glass grid gap-5 rounded-xl p-4 md:p-6"
      onSubmit={(e) => {
        e.preventDefault()
        save()
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault()
          save()
        }
      }}
    >
      <fieldset className="grid gap-2">
        <legend className="text-eyebrow pb-2 text-text-accent">Save to</legend>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
          {captureDestinations.map((d) => {
            const Icon = icons[d.id]
            const selected = d.id === destination
            return (
              <label
                key={d.id}
                className={cn(
                  "press flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2.5 outline-none",
                  "has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50",
                  selected
                    ? "border-accent-500 bg-secondary text-secondary-foreground"
                    : "border-field-border bg-field hover:bg-track",
                )}
              >
                <input
                  type="radio"
                  name="destination"
                  value={d.id}
                  checked={selected}
                  onChange={() => {
                    setDestination(d.id)
                    setError(undefined)
                  }}
                  className="sr-only"
                />
                <Icon className={cn("size-5 shrink-0", selected ? "text-text-accent" : "text-muted-foreground")} />
                <span className="text-body-strong">{d.label}</span>
              </label>
            )
          })}
        </div>
        <p className="text-caption text-muted-foreground">{current.hint}</p>
      </fieldset>

      <div className="grid gap-1.5">
        <Label htmlFor="capture-title">Title</Label>
        <Input
          id="capture-title"
          value={draft.title}
          maxLength={200}
          placeholder={placeholders[destination]}
          onChange={(e) => update("title", e.target.value)}
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="capture-text">Text</Label>
        <Textarea
          id="capture-text"
          value={draft.text}
          rows={5}
          onChange={(e) => update("text", e.target.value)}
          autoFocus={!initial.text && !initial.url && !initial.title}
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="capture-url">Link</Label>
        {/* type="text": a browser's own url check would refuse "example.com"; save() adds the https:// */}
        <Input
          id="capture-url"
          type="text"
          inputMode="url"
          autoComplete="url"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder="https://"
          value={draft.url}
          aria-invalid={urlError ? true : undefined}
          aria-describedby={urlError ? "capture-url-error" : undefined}
          onChange={(e) => update("url", e.target.value)}
        />
        {urlError && (
          <p id="capture-url-error" className="text-sm text-destructive">
            {urlError}
          </p>
        )}
      </div>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="lg" disabled={pending} className="h-11 max-sm:flex-1 md:h-9">
          {pending ? "Saving…" : `Save to ${current.label}`}
        </Button>
        <Button
          size="lg"
          variant="ghost"
          className="h-11 md:h-9"
          nativeButton={false}
          render={<Link href="/app" transitionTypes={NAV_BACK} />}
        >
          Cancel
        </Button>
        <span className="text-caption ml-auto hidden text-muted-foreground md:inline">⌘ Enter to save</span>
      </div>
    </form>
  )
}
