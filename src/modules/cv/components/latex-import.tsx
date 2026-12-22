"use client"

import { useEffect, useState, useTransition, type ReactNode } from "react"
import { toast } from "sonner"
import { Upload } from "@/components/icons"
import { Sheet } from "@/components/sheet"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { safeAction } from "@/lib/optimistic"
import { cn } from "@/lib/utils"
import { defaultChoice, type ImportChoice, type ImportPlan, type PlanEntry, type ProfileField } from "../lib/import-plan"
import type { Cv, EntryKind } from "../schema"
import { importCvLatex, previewCvLatex } from "../server-actions"

const FIELD_LABELS: Record<ProfileField, string> = { fullName: "Name", headline: "Headline", location: "Location", summary: "Summary" }
const KINDS: { kind: EntryKind; title: string; compact: boolean }[] = [
  { kind: "experience", title: "Experience", compact: false },
  { kind: "education", title: "Education", compact: false },
  { kind: "skills", title: "Skills", compact: true },
  { kind: "languages", title: "Languages", compact: true },
]
const checkbox = "size-4 shrink-0 accent-[var(--color-accent-600)]"

type Preview = { source: string; plan: ImportPlan; choice: ImportChoice }

/**
 * Import from LaTeX: pick or paste a .tex résumé, see what it would add (and
 * what's already there), untick what you don't want, import. The server builds
 * the same plan again inside the import, so nothing is duplicated even if the
 * CV changed in between.
 */
export function LatexImport({ open, onOpenChange, onImported }: { open: boolean; onOpenChange: (open: boolean) => void; onImported: (cv: Cv) => void }) {
  const [source, setSource] = useState("")
  const [fileName, setFileName] = useState<string | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  // Paste or pick → a preview a moment later; typing doesn't fire one per key.
  useEffect(() => {
    if (!source.trim()) return
    let cancelled = false
    const timer = setTimeout(() => {
      // A dropped connection comes back as an error to show, not a preview stuck on "Reading…".
      void safeAction(() => previewCvLatex(source)).then((result) => {
        if (cancelled) return
        if (!result.ok) return setError(result.error)
        setError(null)
        setPreview({ source, plan: result.plan, choice: defaultChoice(result.plan) })
      })
    }, 350)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [source])

  const current = preview && preview.source === source && source.trim() ? preview : null

  function reset() {
    setSource("")
    setFileName(null)
    setPreview(null)
    setError(null)
  }

  async function readFile(file: File) {
    if (file.size > 300_000) return setError("That file is over 300 KB; a résumé .tex is far smaller.")
    const buffer = await file.arrayBuffer()
    let text: string
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(buffer)
    } catch {
      text = new TextDecoder("windows-1250").decode(buffer)
    }
    setSource(text)
    setFileName(file.name)
    setError(null)
  }

  function choose(patch: Partial<ImportChoice>) {
    setPreview((p) => (p ? { ...p, choice: { ...p.choice, ...patch } } : p))
  }

  function toggleEntry(key: string, on: boolean) {
    if (!current) return
    const set = new Set(current.choice.entries)
    if (on) set.add(key)
    else set.delete(key)
    choose({ entries: [...set] })
  }

  function toggleField(field: ProfileField, on: boolean) {
    if (!current) return
    choose({ profile: on ? [...current.choice.profile, field] : current.choice.profile.filter((f) => f !== field) })
  }

  const plan = current?.plan
  const choice = current?.choice
  const newEntries = plan?.entries.filter((e) => e.status === "new") ?? []
  const similar = plan?.entries.filter((e) => e.status === "similar") ?? []
  const picked = choice ? [...newEntries, ...similar].filter((e) => choice.entries.includes(e.key)).length : 0
  const profileChanges = choice ? choice.profile.length + (choice.contacts ? (plan?.contacts.add.length ?? 0) : 0) : 0
  const nothing = picked === 0 && profileChanges === 0

  function submit() {
    if (!current || nothing) return
    start(async () => {
      const result = await safeAction(() => importCvLatex({ source: current.source, ...current.choice }))
      if (!result.ok) return setError(result.error)
      const parts = [
        result.created ? `${result.created} ${result.created === 1 ? "entry" : "entries"} added` : "",
        result.profileFields || result.contacts ? "profile updated" : "",
      ].filter(Boolean)
      toast.success(parts.length ? `Imported: ${parts.join(", ")}` : "Nothing new to import")
      onImported(result.cv)
      reset()
      onOpenChange(false)
    })
  }

  const label = picked
    ? `Import ${picked} ${picked === 1 ? "entry" : "entries"}${profileChanges ? " + profile" : ""}`
    : profileChanges
      ? "Update profile"
      : "Nothing to import"

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="Import from LaTeX"
      description="Adds what your .tex résumé has and the CV doesn't. Nothing is replaced unless you tick it."
      className="sm:max-w-2xl"
    >
      {/* The body scrolls, not the sheet: the sheet's glass edge is drawn by a pseudo-element that would scroll away. */}
      <div className="relative grid max-h-[calc(100svh-13rem)] gap-4 overflow-y-auto overscroll-contain p-4 max-sm:max-h-[calc(92svh-12rem)]">
        <section aria-labelledby="latex-source" className="grid gap-2">
          <h3 id="latex-source" className="sr-only">
            Your résumé
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-small inline-flex h-11 cursor-pointer items-center gap-1.5 rounded-lg bg-primary px-3 text-primary-foreground outline-none focus-within:ring-3 focus-within:ring-ring/50 hover:bg-primary/80 md:h-9 [&_svg]:size-4">
              <Upload />
              Choose a .tex file
              <input
                type="file"
                accept=".tex,.latex,.txt,text/x-tex,application/x-tex,text/plain"
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) void readFile(file)
                  e.target.value = ""
                }}
              />
            </label>
            <span className="text-caption min-w-0 truncate text-muted-foreground">{fileName ?? "or paste it below"}</span>
          </div>
          <label htmlFor="latex-text" className="sr-only">
            LaTeX source
          </label>
          <Textarea
            id="latex-text"
            value={source}
            onChange={(e) => {
              setSource(e.target.value)
              setFileName(null)
              // The old error was about the old text: an edit (or clearing it) starts over.
              setError(null)
            }}
            rows={fileName ? 3 : 5}
            placeholder={"\\documentclass{article}\n\\begin{document}\n\\section{Experience}\n…"}
            className="max-h-48 font-mono text-xs max-md:text-base"
            spellCheck={false}
          />
          <p className="text-caption text-muted-foreground">
            Reads Jake’s résumé template, moderncv, Awesome-CV and plain <code>\section</code> + itemize files. Projects go to Experience.
          </p>
        </section>

        {error && (
          <p role="alert" className="text-meta text-destructive">
            {error}
          </p>
        )}

        {source.trim() && !current && !error && (
          <p className="text-meta text-muted-foreground" aria-live="polite">
            Reading…
          </p>
        )}

        {plan && choice && (
          <>
            <p className="text-meta text-muted-foreground tabular-nums" aria-live="polite">
              {newEntries.length} new · {plan.entries.filter((e) => e.status === "exists").length} already in your CV
              {similar.length > 0 && ` · ${similar.length} similar, left out unless you tick them`}
              {plan.entries.some((e) => e.status === "repeat") && ` · ${plan.entries.filter((e) => e.status === "repeat").length} repeated in the file`}
            </p>

            {(plan.fields.length > 0 || plan.contacts.add.length > 0 || plan.contacts.present.length > 0) && (
              <Group title="Profile">
                <ul className="grid gap-1">
                  {plan.fields.map((f) => (
                    <li key={f.field}>
                      {f.status === "same" ? (
                        <Row muted title={`${FIELD_LABELS[f.field]}: ${f.incoming}`} note="Same as in your CV" />
                      ) : (
                        <Row
                          checked={choice.profile.includes(f.field)}
                          onChange={(on) => toggleField(f.field, on)}
                          title={`${FIELD_LABELS[f.field]}: ${f.incoming}`}
                          note={f.status === "fill" ? "Empty in your CV now" : `Replaces “${f.current}”`}
                          warn={f.status === "differs"}
                        />
                      )}
                    </li>
                  ))}
                  {plan.contacts.add.length > 0 && (
                    <li>
                      <Row
                        checked={choice.contacts}
                        onChange={(contacts) => choose({ contacts })}
                        title={`Add ${plan.contacts.add.length} ${plan.contacts.add.length === 1 ? "contact" : "contacts"}`}
                        note={plan.contacts.add.map((c) => `${c.label}: ${c.value}`).join(" · ")}
                      />
                    </li>
                  )}
                  {plan.contacts.present.length > 0 && (
                    <li>
                      <Row muted title={`${plan.contacts.present.length} ${plan.contacts.present.length === 1 ? "contact is" : "contacts are"} already there`} note={plan.contacts.present.map((c) => c.label).join(" · ")} />
                    </li>
                  )}
                  {plan.contacts.overflow > 0 && (
                    <li className="text-caption px-2 text-warning-text">
                      {plan.contacts.overflow} more {plan.contacts.overflow === 1 ? "contact doesn’t" : "contacts don’t"} fit: the CV holds 12.
                    </li>
                  )}
                </ul>
              </Group>
            )}

            {KINDS.map(({ kind, title, compact }) => {
              const rows = plan.entries.filter((e) => e.kind === kind)
              if (rows.length === 0) return null
              const fresh = rows.filter((e) => e.status === "new")
              const allOn = fresh.length > 0 && fresh.every((e) => choice.entries.includes(e.key))
              return (
                <Group
                  key={kind}
                  title={title}
                  count={[
                    `${fresh.length} new`,
                    rows.some((e) => e.status === "similar") ? `${rows.filter((e) => e.status === "similar").length} similar` : "",
                    rows.some((e) => e.status === "exists" || e.status === "repeat") ? `${rows.filter((e) => e.status === "exists" || e.status === "repeat").length} skipped` : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  action={
                    fresh.length > 1 ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          const keys = new Set(fresh.map((e) => e.key))
                          choose({ entries: allOn ? choice.entries.filter((k) => !keys.has(k)) : [...new Set([...choice.entries, ...keys])] })
                        }}
                      >
                        {allOn ? "None" : "All"}
                      </Button>
                    ) : null
                  }
                >
                  <ul className={cn(compact ? "flex flex-wrap gap-1.5" : "grid gap-1")}>
                    {rows.map((e) => (
                      <li key={e.key} className={cn(compact && "min-w-0")}>
                        <EntryRow entry={e} compact={compact} checked={choice.entries.includes(e.key)} onChange={(on) => toggleEntry(e.key, on)} />
                      </li>
                    ))}
                  </ul>
                </Group>
              )
            })}

            {plan.warnings.length > 0 && (
              <details className="text-meta">
                <summary className="cursor-pointer text-warning-text">
                  {plan.warnings.length} {plan.warnings.length === 1 ? "thing was" : "things were"} left out
                </summary>
                <ul className="text-caption mt-1 grid list-disc gap-0.5 pl-5 text-muted-foreground">
                  {plan.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              </details>
            )}
          </>
        )}
      </div>

      <div className="flex flex-col-reverse gap-2 border-t border-hairline p-4 sm:flex-row sm:items-center sm:justify-end">
        <Button variant="ghost" size="lg" className="h-11 md:h-9" onClick={() => onOpenChange(false)}>
          Cancel
        </Button>
        <Button size="lg" className="h-11 md:h-9" onClick={submit} disabled={!current || nothing || pending}>
          {pending ? "Importing…" : current ? label : "Import"}
        </Button>
      </div>
    </Sheet>
  )
}

function Group({ title, count, action, children }: { title: string; count?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="grid gap-1.5" aria-label={title}>
      <header className="flex min-h-8 items-center justify-between gap-2">
        <h3 className="text-eyebrow text-text-accent">
          {title}
          {count && <span className="text-caption ml-2 font-normal tracking-normal text-muted-foreground normal-case">{count}</span>}
        </h3>
        {action}
      </header>
      {children}
    </section>
  )
}

function Row({
  checked,
  onChange,
  title,
  note,
  muted,
  warn,
}: {
  checked?: boolean
  onChange?: (on: boolean) => void
  title: string
  note?: string
  muted?: boolean
  warn?: boolean
}) {
  const body = (
    <span className="grid min-w-0 gap-0.5">
      <span className={cn("text-body truncate", muted && "text-muted-foreground")}>{title}</span>
      {note && <span className={cn("text-caption line-clamp-2", warn ? "text-warning-text" : "text-muted-foreground")}>{note}</span>}
    </span>
  )
  if (!onChange) return <div className="flex min-h-11 items-start gap-2.5 rounded-lg px-2 py-1.5 pl-[2.125rem] md:min-h-9">{body}</div>
  return (
    <label className="flex min-h-11 cursor-pointer items-start gap-2.5 rounded-lg px-2 py-1.5 hover:bg-secondary md:min-h-9">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className={cn(checkbox, "mt-0.5")} />
      {body}
    </label>
  )
}

function EntryRow({ entry, compact, checked, onChange }: { entry: PlanEntry; compact: boolean; checked: boolean; onChange: (on: boolean) => void }) {
  const skipped = entry.status === "exists" || entry.status === "repeat"
  const why =
    entry.status === "exists"
      ? entry.match && entry.match !== [entry.title, entry.subtitle].filter(Boolean).join(" · ")
        ? `In your CV as “${entry.match}”`
        : "Already in your CV"
      : entry.status === "repeat"
        ? "Repeated in the file"
        : entry.status === "similar"
          ? `Looks like “${entry.match}” in your CV`
          : ""
  if (compact) {
    const text = entry.subtitle ? `${entry.title} · ${entry.subtitle}` : entry.title
    return (
      <label
        title={why || undefined}
        className={cn(
          "text-meta flex min-h-9 max-w-full cursor-pointer items-center gap-1.5 rounded-full pointer-coarse:min-h-11 border border-hairline bg-field py-1 pr-3 pl-2 has-[:checked]:border-accent-500/50",
          skipped && "cursor-default text-muted-foreground",
        )}
      >
        <input type="checkbox" checked={!skipped && checked} disabled={skipped} onChange={(e) => onChange(e.target.checked)} className={checkbox} />
        <span className="truncate">{text}</span>
        {why && <span className="sr-only">({why})</span>}
      </label>
    )
  }
  const meta = [entry.subtitle, entry.period].filter(Boolean).join(" · ")
  const lines = entry.fields && "description" in entry.fields ? entry.fields.description.split("\n").filter((l) => l.trim().startsWith("- ")).length : 0
  const notes = [...(why ? [why] : []), ...entry.notes, ...(lines ? [`${lines} ${lines === 1 ? "bullet" : "bullets"}`] : [])]
  return (
    <label className={cn("flex min-h-11 items-start gap-2.5 rounded-lg px-2 py-1.5 md:min-h-9", skipped ? "cursor-default" : "cursor-pointer hover:bg-secondary")}>
      <input type="checkbox" checked={!skipped && checked} disabled={skipped} onChange={(e) => onChange(e.target.checked)} className={cn(checkbox, "mt-0.5")} />
      <span className="grid min-w-0 gap-0.5">
        <span className={cn("text-body-strong truncate", skipped && "font-normal text-muted-foreground")}>{entry.title}</span>
        {meta && <span className="text-meta truncate text-muted-foreground">{meta}</span>}
        {notes.length > 0 && <span className="text-caption text-muted-foreground">{notes.join(" · ")}</span>}
      </span>
    </label>
  )
}
