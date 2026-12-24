"use client"

import { useState, useTransition, type FormEvent } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Field, fieldClass } from "@/components/editor-fields"
import { ArrowLeft, Bell, Paperclip, Pencil, Plus, Receipt, ShieldWarning, Trash2 } from "@/components/icons"
import { pendingRemovals } from "@/components/list/pending"
import { NAV_BACK, NAV_FORWARD } from "@/components/motion"
import { Button, buttonVariants } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { safeAction } from "@/lib/optimistic"
import { removeWithUndo } from "@/lib/undo-toast"
import { cn } from "@/lib/utils"
import { formatMoney } from "@/modules/budget/lib/money"
import { rawHref } from "@/modules/files/lib/links"
import { formatDate } from "../lib/dates"
import { REMINDER_TIME } from "../lib/reminders"
import { outcomeLabels } from "../lib/status"
import { warrantyClaimOutcomes, type Claim, type LinkedFile, type WarrantyClaimOutcome, type WarrantyDetail, type WarrantyFileKind } from "../schema"
import {
  addWarrantyClaim,
  attachWarrantyFiles,
  deleteWarranty,
  deleteWarrantyClaim,
  detachWarrantyFile,
  setWarrantyFileKind,
  updateWarrantyClaim,
} from "../server-actions"
import { StatusChip, WarrantyIcon } from "./bits"
import { FilesEditor } from "./files-editor"

/** One purchase: its dates and status, the receipt in one tap, files, the claim log and reminders. */
export function ItemView({ item }: { item: WarrantyDetail }) {
  const router = useRouter()

  function remove() {
    const id = item.id
    removeWithUndo({
      message: `“${item.name}” deleted`,
      hide: () => {
        pendingRemovals.add(id)
        router.push("/app/warranties", { transitionTypes: NAV_BACK })
      },
      restore: () => {
        pendingRemovals.remove(id)
        router.push(`/app/warranties/${id}`)
      },
      commit: () => deleteWarranty({ id }),
    })
  }

  return (
    <article className="mx-auto grid w-full max-w-2xl gap-4">
      <div className="flex min-h-9 items-center gap-1">
        <Link href="/app/warranties" transitionTypes={NAV_BACK} className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "-ml-2.5 text-muted-foreground")}>
          <ArrowLeft />
          Warranties
        </Link>
        <div className="ml-auto flex items-center gap-1">
          <Link href={`/app/warranties/${item.id}/edit`} transitionTypes={NAV_FORWARD} className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "h-11 md:h-9")}>
            <Pencil />
            Edit
          </Link>
          <Button variant="ghost" size="icon" className="size-11 md:size-9" onClick={remove} aria-label="Delete warranty">
            <Trash2 />
          </Button>
        </div>
      </div>

      <section className="glass grid gap-4 rounded-xl p-4 [--glass-shadow:var(--shadow-glass-lg)] md:p-6" aria-labelledby="item-title">
        <div className="flex items-start gap-3">
          <WarrantyIcon tone={item.status.tone} className="size-12" />
          <div className="grid min-w-0 flex-1 gap-1">
            {item.shop && <p className="text-eyebrow truncate text-text-accent">{item.shop}</p>}
            <h1 id="item-title" className="text-greeting wrap-anywhere">
              {item.name}
            </h1>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <StatusChip status={item.status} />
          <p className="text-meta text-muted-foreground">{item.status.detail}</p>
        </div>
        <dl className="grid grid-cols-2 gap-3 border-t border-hairline pt-4">
          <div className="grid gap-0.5">
            <dt className="text-caption text-muted-foreground">Bought</dt>
            <dd className="text-body tabular-nums">{formatDate(item.purchasedOn)}</dd>
          </div>
          <div className="grid gap-0.5">
            <dt className="text-caption text-muted-foreground">Covered until</dt>
            <dd className="text-body-strong tabular-nums">{formatDate(item.endsOn)}</dd>
          </div>
          <div className="grid gap-0.5">
            <dt className="text-caption text-muted-foreground">Warranty</dt>
            <dd className="text-body">{item.periodLabel}</dd>
          </div>
          <div className="grid gap-0.5">
            <dt className="text-caption text-muted-foreground">Price</dt>
            <dd className="text-body tabular-nums">{item.price ? formatMoney(item.price.minor, item.price.currency) : "—"}</dd>
          </div>
          {item.serialNumber && (
            <div className="col-span-2 grid gap-0.5">
              <dt className="text-caption text-muted-foreground">Serial number</dt>
              <dd className="text-body font-mono break-all select-all">{item.serialNumber}</dd>
            </div>
          )}
        </dl>
        {item.notes && <p className="text-body whitespace-pre-line wrap-anywhere text-muted-foreground">{item.notes}</p>}
        <div className="flex flex-wrap gap-2 border-t border-hairline pt-4">
          {item.receipt ? (
            <a href={rawHref(item.receipt.id, "inline")} target="_blank" rel="noopener" className={cn(buttonVariants({ size: "lg" }), "h-11 md:h-9")}>
              <Receipt />
              Open the receipt
            </a>
          ) : (
            <a href="#files" className={cn(buttonVariants({ variant: "outline", size: "lg" }), "h-11 md:h-9")}>
              <Receipt />
              Add the receipt
            </a>
          )}
          {item.budgetHref && (
            <Link href={item.budgetHref} className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "h-11 max-w-full md:h-9")}>
              <span className="truncate tabular-nums">{item.transaction ? `In Budget · ${formatMoney(item.transaction.amountMinor, item.transaction.currency)} · ${item.transaction.accountName}` : "In Budget"}</span>
            </Link>
          )}
        </div>
      </section>

      <FilesCard item={item} />
      <ClaimsCard item={item} />
      <RemindersCard item={item} />
    </article>
  )
}

function FilesCard({ item }: { item: WarrantyDetail }) {
  const [files, setFiles] = useState<LinkedFile[]>(item.files)
  const [, start] = useTransition()

  function add(file: { id: string; name: string; mime: string; size: number }, kind: WarrantyFileKind) {
    if (files.some((f) => f.id === file.id)) return
    setFiles((list) => [...list, { ...file, kind }])
    start(async () => {
      const result = await safeAction(() => attachWarrantyFiles({ id: item.id, files: [{ fileId: file.id, kind }] }))
      if (!result.ok) {
        setFiles((list) => list.filter((f) => f.id !== file.id))
        toast.error(result.error)
      } else toast.success(kind === "receipt" ? "Receipt linked" : "File linked")
    })
  }

  function kindOf(file: LinkedFile, kind: WarrantyFileKind) {
    const before = file.kind
    setFiles((list) => list.map((f) => (f.id === file.id ? { ...f, kind } : f)))
    start(async () => {
      const result = await safeAction(() => setWarrantyFileKind({ id: item.id, fileId: file.id, kind }))
      if (!result.ok) {
        setFiles((list) => list.map((f) => (f.id === file.id ? { ...f, kind: before } : f)))
        toast.error(result.error)
      }
    })
  }

  function remove(file: LinkedFile) {
    removeWithUndo({
      message: `${file.name} unlinked. It stays in Files.`,
      hide: () => setFiles((list) => list.filter((f) => f.id !== file.id)),
      restore: () => setFiles((list) => (list.some((f) => f.id === file.id) ? list : [...list, file])),
      commit: () => detachWarrantyFile({ id: item.id, fileId: file.id }),
    })
  }

  return (
    <section id="files" aria-labelledby="item-files" className="glass grid scroll-mt-28 gap-3 rounded-xl p-4 md:p-6">
      <h2 id="item-files" className="text-card-title flex items-center gap-2">
        <Paperclip className="size-4 text-text-accent" />
        Receipt and files
      </h2>
      {files.length === 0 && <p className="text-meta text-muted-foreground">The receipt, the invoice, the warranty card, the manual: photos or PDFs, kept privately in Files.</p>}
      <FilesEditor label="Linked files" files={files} onAdd={add} onRemove={remove} onKind={kindOf} />
    </section>
  )
}

const outcomeTone = (outcome: WarrantyClaimOutcome) =>
  outcome === "open" ? "bg-warning-surface text-warning-text font-semibold" : outcome === "rejected" ? "bg-error-surface text-destructive" : "bg-track text-muted-foreground"

function ClaimsCard({ item }: { item: WarrantyDetail }) {
  const [editing, setEditing] = useState<Claim | "new" | null>(null)
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  const claims = item.claims.filter((c) => !hidden.has(c.id))

  function remove(claim: Claim) {
    removeWithUndo({
      message: "Claim deleted",
      hide: () => setHidden((s) => new Set(s).add(claim.id)),
      restore: () =>
        setHidden((s) => {
          const next = new Set(s)
          next.delete(claim.id)
          return next
        }),
      commit: () => deleteWarrantyClaim({ claimId: claim.id }),
    })
  }

  return (
    <section aria-labelledby="item-claims" className="glass grid gap-3 rounded-xl p-4 md:p-6">
      <div className="flex min-h-9 flex-wrap items-center gap-2">
        <h2 id="item-claims" className="text-card-title flex items-center gap-2">
          <ShieldWarning className="size-4 text-text-accent" />
          Claims
        </h2>
        <Button type="button" variant="ghost" className="ml-auto h-11 md:h-9" onClick={() => setEditing("new")}>
          <Plus />
          Log a claim
        </Button>
      </div>
      {claims.length === 0 ? (
        <p className="text-meta text-muted-foreground">Something broke? Log the claim here: when you took it back, what happened and how it ended.</p>
      ) : (
        <ul className="motion-list grid divide-y divide-hairline">
          {claims.map((claim) => (
            <li key={claim.id} className="grid gap-1 py-2.5 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="text-body-strong tabular-nums">Claimed {formatDate(claim.claimedOn)}</span>
                <span className={`text-caption ${cn("inline-flex h-6 items-center rounded-md px-2 whitespace-nowrap", outcomeTone(claim.outcome))}`}>
                  {outcomeLabels[claim.outcome]}
                </span>
                {claim.resolvedOn && <span className="text-caption text-muted-foreground tabular-nums">{formatDate(claim.resolvedOn)}</span>}
              </div>
              <p className="text-meta break-words">{claim.issue}</p>
              {claim.resolution && <p className="text-meta break-words text-muted-foreground">{claim.resolution}</p>}
              <div className="-ml-2 flex items-center gap-x-1">
                <button
                  type="button"
                  onClick={() => setEditing(claim)}
                  className="text-caption flex min-h-11 items-center gap-1 rounded-lg px-2 text-text-accent outline-none hover:bg-track focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-8"
                >
                  <Pencil className="size-3.5" />
                  {claim.outcome === "open" ? "Update" : "Edit"}
                </button>
                <button
                  type="button"
                  onClick={() => remove(claim)}
                  className="text-caption ml-auto flex min-h-11 items-center gap-1 rounded-lg px-2 text-muted-foreground outline-none hover:bg-track hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-8"
                  aria-label={`Delete the claim of ${formatDate(claim.claimedOn)}`}
                >
                  <Trash2 className="size-3.5" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <ClaimDialog key={editing === null ? "closed" : editing === "new" ? "new" : editing.id} item={item} claim={editing} onClose={() => setEditing(null)} />
    </section>
  )
}

/** Log a claim, or update one (settle it: repaired, replaced, refunded, rejected). */
function ClaimDialog({ item, claim, onClose }: { item: WarrantyDetail; claim: Claim | "new" | null; onClose: () => void }) {
  const existing = claim && claim !== "new" ? claim : null
  const [claimedOn, setClaimedOn] = useState(existing?.claimedOn ?? item.today)
  const [issue, setIssue] = useState(existing?.issue ?? "")
  const [outcome, setOutcome] = useState<WarrantyClaimOutcome>(existing?.outcome ?? "open")
  const [resolution, setResolution] = useState(existing?.resolution ?? "")
  const [resolvedOn, setResolvedOn] = useState(existing?.resolvedOn ?? item.today)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!issue.trim()) return setError("Say what happened, e.g. The battery stopped charging.")
    if (!claimedOn || claimedOn > item.today) return setError("Pick the day you claimed it (today or earlier).")
    const settled = outcome !== "open"
    if (settled && resolvedOn && resolvedOn < claimedOn) return setError("It can't be settled before it was claimed.")
    const fields = { claimedOn, issue, outcome, resolution, resolvedOn: settled ? resolvedOn || null : null }
    start(async () => {
      const result = existing ? await safeAction(() => updateWarrantyClaim({ claimId: existing.id, ...fields })) : await safeAction(() => addWarrantyClaim({ id: item.id, ...fields }))
      if (!result.ok) return setError(result.error)
      toast.success(existing ? "Claim saved" : "Claim logged")
      onClose()
    })
  }

  return (
    <Dialog open={claim !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="glass glass-menu max-h-[90svh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{existing ? "Claim" : "Log a claim"}</DialogTitle>
          <DialogDescription>An open claim, a replacement or a refund stops the reminders for {item.name}.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="grid gap-4" aria-label={existing ? "Update claim" : "Log a claim"}>
          <Field label="Claimed on">
            {(id) => (
              <input
                id={id}
                type="date"
                value={claimedOn}
                max={item.today}
                onChange={(e) => {
                  setClaimedOn(e.target.value)
                  setError(null)
                }}
                className={cn(fieldClass, "h-11 tabular-nums md:h-9 dark:[color-scheme:dark]")}
              />
            )}
          </Field>
          <Field label="What happened">
            {(id) => (
              <textarea
                id={id}
                value={issue}
                onChange={(e) => {
                  setIssue(e.target.value)
                  setError(null)
                }}
                maxLength={1000}
                rows={2}
                placeholder="e.g. The battery stopped charging."
                className={cn(fieldClass, "field-sizing-content h-auto min-h-16 resize-none py-2 text-base leading-6 md:text-sm")}
              />
            )}
          </Field>
          <fieldset className="grid gap-2">
            <legend className="text-small mb-1.5 text-muted-foreground">Outcome</legend>
            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Outcome">
              {warrantyClaimOutcomes.map((o) => (
                <button
                  key={o}
                  type="button"
                  role="radio"
                  aria-checked={outcome === o}
                  onClick={() => setOutcome(o)}
                  className={cn(
                    "text-small h-11 rounded-lg border px-3 outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 md:h-9",
                    outcome === o ? "border-primary bg-primary text-primary-foreground" : "border-field-border bg-field text-muted-foreground hover:text-foreground",
                  )}
                >
                  {o === "open" ? "Still open" : outcomeLabels[o]}
                </button>
              ))}
            </div>
          </fieldset>
          {outcome !== "open" && (
            <div className="grid gap-4">
              <Field label="Settled on">
                {(id) => (
                  <input
                    id={id}
                    type="date"
                    value={resolvedOn}
                    min={claimedOn}
                    onChange={(e) => setResolvedOn(e.target.value)}
                    className={cn(fieldClass, "h-11 tabular-nums md:h-9 dark:[color-scheme:dark]")}
                  />
                )}
              </Field>
            </div>
          )}
          <Field label="What the shop said or did (optional)">
            {(id) => (
              <textarea
                id={id}
                value={resolution}
                onChange={(e) => setResolution(e.target.value)}
                maxLength={1000}
                rows={2}
                placeholder="e.g. Sent to the service centre, 30 days."
                className={cn(fieldClass, "field-sizing-content h-auto min-h-16 resize-none py-2 text-base leading-6 md:text-sm")}
              />
            )}
          </Field>
          {error && (
            <p role="alert" className="text-caption text-destructive">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2 border-t border-hairline pt-4">
            <Button type="submit" size="lg" className="h-11 md:h-9" disabled={pending}>
              {existing ? "Save" : "Log claim"}
            </Button>
            <Button type="button" variant="ghost" size="lg" className="h-11 md:h-9" onClick={onClose}>
              Cancel
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function RemindersCard({ item }: { item: WarrantyDetail }) {
  const next = item.nextReminder
  const text =
    item.status.tone === "claimed"
      ? "No reminders while a claim is open, or after a replacement or refund."
      : item.status.tone === "expired"
        ? "It has ended, so there's nothing more to remind you about."
        : `At ${REMINDER_TIME}, 30 days and 7 days before it ends, with the receipt.`
  return (
    <section aria-labelledby="item-reminders" className="glass grid gap-2 rounded-xl p-4 md:p-6">
      <h2 id="item-reminders" className="text-card-title flex items-center gap-2">
        <Bell className="size-4 text-text-accent" />
        Telegram reminders
      </h2>
      <p className="text-meta text-muted-foreground">{text}</p>
      {next && (
        <p className="text-meta">
          Next: {formatDate(next.day)} at {REMINDER_TIME} · {next.days} days before
        </p>
      )}
    </section>
  )
}
