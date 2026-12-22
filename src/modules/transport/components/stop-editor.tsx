"use client"

import { useEffect, useId, useState, useTransition } from "react"
import { toast } from "sonner"
import { Field, fieldClass, Toggle } from "@/components/editor-fields"
import { Search } from "@/components/icons"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { safeAction } from "@/lib/optimistic"
import { cn } from "@/lib/utils"
import { zoneLabel } from "../lib/stops"
import type { PlatformPreview, SavedStop, StopMatch } from "../schema"
import { findStops, platformPreview, saveStop } from "../server-actions"
import { LineBadge } from "./line-badge"

/**
 * Adding a stop (search by name, then pick it) or editing a saved one:
 * which platforms (each with what leaves from it, so the direction is
 * clear), which lines, a label and when it shows on Today.
 */
export function StopEditor({ stop, onDone }: { stop?: SavedStop; onDone?: () => void }) {
  const [group, setGroup] = useState<StopMatch | null>(null)
  const [loadingGroup, setLoadingGroup] = useState(Boolean(stop))

  // Editing: find the saved stop's platforms again, so other platforms can be added.
  useEffect(() => {
    if (!stop) return
    let cancelled = false
    void safeAction(() => findStops(stop.name)).then((res) => {
      if (cancelled) return
      const found = res.ok ? res.value.find((g) => g.platforms.some((p) => stop.stopIds.includes(p.id))) : undefined
      setGroup(
        found ?? {
          name: stop.name,
          node: null,
          zone: "",
          zoneLabel: "",
          platformsLabel: "",
          platforms: stop.stopIds.map((id, i) => ({ id, code: stop.platforms[i] ?? "" })),
        },
      )
      setLoadingGroup(false)
    })
    return () => {
      cancelled = true
    }
  }, [stop])

  if (!group) {
    if (loadingGroup) return <p className="text-meta text-muted-foreground">Loading the stop…</p>
    return <StopSearch onPick={setGroup} />
  }
  return (
    <StopForm
      key={group.platforms.map((p) => p.id).join()}
      group={group}
      stop={stop}
      onChange={stop ? undefined : () => setGroup(null)}
      onDone={() => {
        if (!stop) setGroup(null)
        onDone?.()
      }}
    />
  )
}

function StopSearch({ onPick }: { onPick: (g: StopMatch) => void }) {
  const id = useId()
  const [query, setQuery] = useState("")
  const [results, setResults] = useState<StopMatch[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [searching, startSearch] = useTransition()

  function search(event: React.FormEvent) {
    event.preventDefault()
    startSearch(async () => {
      const res = await safeAction(() => findStops(query))
      if (!res.ok) {
        setResults(null)
        setProblem(res.error)
        return
      }
      setProblem(res.value.length ? null : `No stop called “${query.trim()}”. Check the spelling, or try part of the name.`)
      setResults(res.value)
    })
  }

  return (
    <div className="grid gap-3">
      <form onSubmit={search} className="flex gap-2" role="search">
        <label htmlFor={`${id}-q`} className="sr-only">
          Stop name
        </label>
        <Input
          id={`${id}-q`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="e.g. Malostranská"
          autoComplete="off"
          enterKeyHint="search"
          aria-describedby={problem ? `${id}-problem` : undefined}
          aria-invalid={problem ? true : undefined}
          className="h-11 min-w-0 flex-1 text-base md:h-9 md:text-sm"
        />
        <Button type="submit" variant="outline" className="h-11 md:h-9" disabled={searching || query.trim().length < 2}>
          <Search />
          {searching ? "Searching…" : "Search"}
        </Button>
      </form>
      {problem && (
        <p id={`${id}-problem`} className="text-caption text-destructive" role="alert">
          {problem}
        </p>
      )}
      {results && results.length > 0 && (
        <ul className="grid gap-1" aria-label="Stops found">
          {results.map((r) => (
            <li key={`${r.name}-${r.node ?? r.platforms[0]?.id}`}>
              <button
                type="button"
                onClick={() => onPick(r)}
                className="press flex min-h-11 w-full items-center justify-between gap-3 rounded-lg border border-field-border bg-field px-3 py-2 text-left outline-none transition-colors hover:border-accent-500/50 focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-9"
              >
                <span className="text-body-strong min-w-0 truncate">{r.name}</span>
                <span className="text-caption shrink-0 text-right text-muted-foreground">{[r.zoneLabel, r.platformsLabel].filter(Boolean).join(" · ")}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-caption text-muted-foreground">Any PID stop: Prague and the region. Looked up on Golemio by the server.</p>
    </div>
  )
}

function StopForm({ group, stop, onChange, onDone }: { group: StopMatch; stop?: SavedStop; onChange?: () => void; onDone?: () => void }) {
  const idBase = useId()
  const all = group.platforms.map((p) => p.id)
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set(stop ? stop.stopIds.filter((s) => all.includes(s)) : all))
  const [lines, setLines] = useState<ReadonlySet<string>>(() => new Set(stop?.lines ?? []))
  const [label, setLabel] = useState(stop?.label ?? "")
  const [windowOn, setWindowOn] = useState(Boolean(stop?.showFrom))
  const [from, setFrom] = useState(stop?.showFrom ?? "06:00")
  const [until, setUntil] = useState(stop?.showUntil ?? "10:00")
  const [previews, setPreviews] = useState<Map<string, PlatformPreview> | null>(null)
  const [saving, startSave] = useTransition()

  useEffect(() => {
    let cancelled = false
    void safeAction(() => platformPreview(group.platforms.map((p) => p.id))).then((res) => {
      if (!cancelled) setPreviews(new Map(res.ok ? res.value.map((p) => [p.id, p]) : []))
    })
    return () => {
      cancelled = true
    }
  }, [group])

  // Lines to filter by: those leaving from the chosen platforms, plus any already saved.
  const lineOptions = new Map<string, PlatformPreview["lines"][number]>()
  for (const pid of chosen) for (const l of previews?.get(pid)?.lines ?? []) lineOptions.set(l.line, l)
  const savedOnly = [...lines].filter((l) => !lineOptions.has(l))

  function toggle<T>(set: ReadonlySet<T>, value: T): Set<T> {
    const next = new Set(set)
    if (next.has(value)) next.delete(value)
    else next.add(value)
    return next
  }

  function submit(event: React.FormEvent) {
    event.preventDefault()
    const stopIds = all.filter((p) => chosen.has(p))
    const whole = stopIds.length === all.length
    startSave(async () => {
      const res = await safeAction(() => saveStop({
        id: stop?.id,
        name: group.name,
        label,
        stopIds,
        platforms: whole ? [] : group.platforms.filter((p) => chosen.has(p.id)).map((p) => p.code),
        // Only lines that still leave from the chosen platforms (or were saved and aren't running right now).
        lines: [...lines],
        showFrom: windowOn ? from : null,
        showUntil: windowOn ? until : null,
      }))
      if (!res.ok) return void toast.error(res.error)
      toast.success(stop ? "Stop saved" : `${res.value.label || res.value.name} added`)
      onDone?.()
    })
  }

  return (
    <form onSubmit={submit} className="grid gap-4">
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="text-card-title min-w-0 break-words">{group.name}</span>
        {group.zone && <span className="text-caption text-muted-foreground">{zoneLabel(group.zone)}</span>}
        {onChange && (
          <Button type="button" variant="link" className="h-auto p-0 text-[13px]" onClick={onChange}>
            Another stop
          </Button>
        )}
      </div>

      <fieldset className="grid gap-1.5">
        <legend className="text-small mb-1.5 text-muted-foreground">Platforms: tick the ones going your way</legend>
        {group.platforms.map((p) => {
          const preview = previews?.get(p.id)
          const checked = chosen.has(p.id)
          return (
            <label
              key={p.id}
              className={cn(
                "flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border px-3 py-2 transition-colors",
                checked ? "border-accent-500/50 bg-accent-500/5" : "border-field-border bg-field",
              )}
            >
              <input
                type="checkbox"
                className="mt-1 size-4 shrink-0 accent-accent-500"
                checked={checked}
                onChange={() => setChosen((c) => toggle(c, p.id))}
                aria-label={p.code ? `Platform ${p.code}` : "Platform"}
                aria-describedby={`${idBase}-${p.id}`}
              />
              <span id={`${idBase}-${p.id}`} className="grid min-w-0 flex-1 gap-1">
                <span className="text-body-strong">{p.code ? `Platform ${p.code}` : "Platform"}</span>
                {preview === undefined && previews === null ? (
                  <span className="text-caption text-muted-foreground">Looking up what leaves from here…</span>
                ) : preview && preview.lines.length > 0 ? (
                  <>
                    <span className="flex flex-wrap gap-1">
                      {preview.lines.map((l) => (
                        <LineBadge key={l.line} line={l.line} mode={l.mode} night={l.night} />
                      ))}
                    </span>
                    <span className="text-caption break-words text-muted-foreground">→ {preview.headsigns.join(" · ")}</span>
                  </>
                ) : (
                  <span className="text-caption text-muted-foreground">Nothing in the next hour</span>
                )}
              </span>
            </label>
          )
        })}
        {chosen.size === 0 && (
          <p className="text-caption text-destructive" role="alert">
            Tick at least one platform.
          </p>
        )}
      </fieldset>

      {(lineOptions.size > 0 || savedOnly.length > 0) && (
        <fieldset className="grid gap-1.5">
          <legend className="text-small mb-1.5 text-muted-foreground">Only these lines (optional)</legend>
          <div className="flex flex-wrap gap-1.5">
            {[...[...lineOptions.values()].sort((a, b) => a.line.localeCompare(b.line, "cs", { numeric: true })), ...savedOnly.map((l) => ({ line: l, mode: "other" as const, night: false }))].map((l) => {
              const on = lines.has(l.line)
              return (
                <button
                  key={l.line}
                  type="button"
                  aria-pressed={on}
                  aria-label={`Line ${l.line}`}
                  onClick={() => setLines((s) => toggle(s, l.line))}
                  className={cn(
                    "press flex min-h-11 items-center gap-1.5 rounded-lg border px-2 outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-9",
                    on ? "border-accent-500 bg-accent-500/10" : "border-field-border bg-field opacity-70 hover:opacity-100",
                  )}
                >
                  <LineBadge line={l.line} mode={l.mode} night={l.night} />
                </button>
              )
            })}
          </div>
          <p className="text-caption text-muted-foreground">{lines.size ? `Showing ${[...lines].join(", ")} only.` : "None picked: every line."}</p>
        </fieldset>
      )}

      <Field label="Label (optional)" hint="Shown instead of the stop's name, e.g. Home → work.">
        {(fieldId) => <input id={fieldId} className={fieldClass} value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} placeholder="Home → work" autoComplete="off" />}
      </Field>

      <div className="grid gap-2">
        <Toggle checked={windowOn} onChange={setWindowOn} label="Only at certain times on Today" description="The page and osbot always show it." />
        {windowOn && (
          <div className="flex items-end gap-2">
            <Field label="From" className="flex-1">
              {(fieldId) => <input id={fieldId} type="time" className={fieldClass} value={from} onChange={(e) => setFrom(e.target.value)} required />}
            </Field>
            <Field label="Until" className="flex-1">
              {(fieldId) => <input id={fieldId} type="time" className={fieldClass} value={until} onChange={(e) => setUntil(e.target.value)} required />}
            </Field>
          </div>
        )}
      </div>

      <div className="flex gap-2">
        <Button type="submit" size="lg" className="h-11 flex-1 md:h-9 md:flex-none" disabled={saving || chosen.size === 0}>
          {saving ? "Saving…" : stop ? "Save" : "Add stop"}
        </Button>
        {(onChange || onDone) && (
          <Button type="button" variant="outline" size="lg" className="h-11 md:h-9" onClick={() => (stop ? onDone?.() : onChange?.())} disabled={saving}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  )
}
