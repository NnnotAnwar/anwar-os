"use client"

import { useState, useTransition } from "react"
import Link from "next/link"
import { toast } from "sonner"
import { CheckCircle, IdentificationBadge, Pencil, Plus, TriangleAlertIcon, WarningCircle } from "@/components/icons"
import { NAV_FORWARD } from "@/components/motion"
import { Button, buttonVariants } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { safeAction } from "@/lib/optimistic"
import { useCloseOnHide } from "@/lib/use-close-on-hide"
import { cn } from "@/lib/utils"
import { kindLabels } from "@/modules/documents/schema"
import { formatDate } from "../lib/dates"
import type { CheckTone, DocumentsCheck } from "../lib/documents-check"
import type { TripDocumentOption } from "../schema"
import { setDocuments } from "../server-actions"
import { Section } from "./bits"

const MONTH_CHOICES = [0, 3, 6]

const TONE_ICON = {
  ok: CheckCircle,
  warn: WarningCircle,
  bad: TriangleAlertIcon,
}
const toneText: Record<CheckTone, string> = {
  ok: "text-emerald-700 dark:text-emerald-300",
  warn: "text-warning-text",
  bad: "text-destructive",
}

/**
 * The documents check: the ID documents this trip needs (from Documents) and
 * whether any expires before, during or too soon after it. Names, kinds and
 * dates only: document numbers are never stored anywhere.
 */
export function DocumentsSection({
  tripId,
  check,
  options,
  documentsAvailable,
}: {
  tripId: string
  check: DocumentsCheck
  options: TripDocumentOption[]
  /** False when the viewer can't use the documents module. */
  documentsAvailable: boolean
}) {
  const [editing, setEditing] = useState(false)
  useCloseOnHide(editing, () => setEditing(false))
  const ruleLine =
    check.months > 0
      ? `Passports and ID cards should stay valid until ${formatDate(check.validUntil)}: ${check.months} months after you return.`
      : "Every document has to be valid until you're back."

  return (
    <Section
      id="documents"
      title="Documents"
      icon={IdentificationBadge}
      aside={
        documentsAvailable && (
          <Button type="button" variant="ghost" className="h-11 md:h-9" onClick={() => setEditing(true)}>
            <Pencil />
            Choose
          </Button>
        )
      }
    >
      {check.documents.length === 0 ? (
        <p className="text-meta text-muted-foreground">
          {options.length
            ? "Pick the documents you're taking (passport, visa, insurance) to check they're valid long enough."
            : "Add your passport and other documents in Documents, with their expiry dates, then pick the ones this trip needs."}
        </p>
      ) : (
        <ul className="motion-list grid gap-1.5">
          {check.documents.map((doc) => {
            const Icon = TONE_ICON[doc.tone]
            return (
              <li key={doc.id}>
                <Link
                  href={`/app/documents/${doc.id}`}
                  transitionTypes={NAV_FORWARD}
                  className={cn(
                    "press flex min-h-11 items-start gap-2.5 rounded-lg px-3 py-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                    doc.tone === "ok" ? "bg-field" : doc.tone === "warn" ? "bg-warning-surface" : "bg-error-surface",
                  )}
                >
                  <Icon className={cn("mt-0.5 size-4 shrink-0", toneText[doc.tone])} />
                  <span className="grid min-w-0 flex-1 gap-0.5">
                    <span className="text-body-strong truncate">
                      {doc.name} <span className="text-caption font-normal text-muted-foreground">· {kindLabels[doc.kind]}</span>
                    </span>
                    <span className={cn("text-caption", doc.tone === "ok" ? "text-muted-foreground" : toneText[doc.tone])}>{doc.message}</span>
                  </span>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
      <p className="text-caption text-muted-foreground">{ruleLine}</p>
      {!options.length && documentsAvailable && (
        <Link href="/app/documents/new" transitionTypes={NAV_FORWARD} className={cn(buttonVariants({ variant: "outline" }), "h-11 justify-self-start md:h-9")}>
          <Plus />
          Add a document
        </Link>
      )}
      <ChooseDialog
        key={editing ? "open" : "closed"}
        open={editing}
        onClose={() => setEditing(false)}
        tripId={tripId}
        options={options}
        selected={check.documents.map((d) => d.id)}
        months={check.months}
      />
    </Section>
  )
}

function ChooseDialog({
  open,
  onClose,
  tripId,
  options,
  selected,
  months,
}: {
  open: boolean
  onClose: () => void
  tripId: string
  options: TripDocumentOption[]
  selected: string[]
  months: number
}) {
  const [ids, setIds] = useState<Set<string>>(new Set(selected))
  const [rule, setRule] = useState(months)
  const [pending, start] = useTransition()
  const choices = [...new Set([...MONTH_CHOICES, months])].sort((a, b) => a - b)

  function save() {
    start(async () => {
      const result = await safeAction(() => setDocuments({
        id: tripId,
        documentIds: [...ids],
        validityMonths: rule,
      }))
      if (!result.ok) return void toast.error(result.error)
      onClose()
    })
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="glass glass-menu grid max-h-[85svh] grid-rows-[auto_minmax(0,1fr)_auto_auto] gap-3 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Documents for this trip</DialogTitle>
          <DialogDescription>Tap the ones you&apos;re taking.</DialogDescription>
        </DialogHeader>
        <ul className="grid min-h-0 grid-cols-1 content-start gap-0.5 overflow-y-auto">
          {options.length === 0 && <li className="text-meta text-muted-foreground">No documents yet. Add them in Documents first.</li>}
          {options.map((doc) => {
            const on = ids.has(doc.id)
            return (
              <li key={doc.id}>
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() =>
                    setIds((s) => {
                      const next = new Set(s)
                      if (on) next.delete(doc.id)
                      else next.add(doc.id)
                      return next
                    })
                  }
                  className={cn(
                    "flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left outline-none hover:bg-track focus-visible:ring-3 focus-visible:ring-ring/50",
                    on && "bg-accent-500/10",
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      "flex size-5 shrink-0 items-center justify-center rounded border",
                      on ? "border-primary bg-primary text-primary-foreground" : "border-field-border bg-field",
                    )}
                  >
                    {on && <CheckCircle className="size-3.5" />}
                  </span>
                  <span className="grid min-w-0 flex-1">
                    <span className="text-body truncate">{doc.name}</span>
                    <span className="text-caption truncate text-muted-foreground">
                      {kindLabels[doc.kind]} · valid until {formatDate(doc.expiresOn)}
                    </span>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
        <fieldset className="grid gap-1.5 border-t border-hairline pt-3">
          <legend className="text-small mb-1 text-muted-foreground">Passport and ID card valid after the return</legend>
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Months after the return">
            {choices.map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={rule === m}
                onClick={() => setRule(m)}
                className={cn(
                  "text-small h-11 rounded-lg border px-3 outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 md:h-9",
                  rule === m ? "border-primary bg-primary text-primary-foreground" : "border-field-border bg-field text-muted-foreground hover:text-foreground",
                )}
              >
                {m === 0 ? "Through the trip" : `${m} months`}
              </button>
            ))}
          </div>
          <p className="text-caption text-muted-foreground">Many countries ask for 6 months; the Schengen area for 3. Applies to passports and ID cards.</p>
        </fieldset>
        <DialogFooter>
          <Button type="button" onClick={save} disabled={pending} className="h-11 md:h-9">
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
