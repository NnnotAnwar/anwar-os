"use client"

import { useId, useState, useTransition } from "react"
import { toast } from "sonner"
import { MapPin, Search } from "@/components/icons"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { safeAction } from "@/lib/optimistic"
import { DEFAULT_PLACE, placeLabel, type Place } from "../lib/places"
import { choosePlace, findPlaces, resetPlace } from "../server-actions"

/** The weather's place: a city search (Open-Meteo's geocoder, through the server) and a way back to Prague. */
export function PlacePicker({ place, saved }: { place: Place; saved: boolean }) {
  const id = useId()
  const [query, setQuery] = useState("")
  const [results, setResults] = useState<Place[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [searching, startSearch] = useTransition()
  const [saving, startSave] = useTransition()

  function search(event: React.FormEvent) {
    event.preventDefault()
    startSearch(async () => {
      const res = await safeAction(() => findPlaces(query))
      if (!res.ok) {
        setResults(null)
        setProblem(res.error)
        return
      }
      setProblem(res.value.length ? null : `No place called “${query.trim()}”. Check the spelling, or try a bigger town nearby.`)
      setResults(res.value)
    })
  }

  function pick(next: Place) {
    startSave(async () => {
      const res = await safeAction(() => choosePlace(next))
      if (!res.ok) return void toast.error(res.error)
      setResults(null)
      setQuery("")
      toast.success(`Weather is for ${res.value.name} now`)
    })
  }

  function reset() {
    startSave(async () => {
      const res = await safeAction(() => resetPlace())
      if (!res.ok) return void toast.error(res.error)
      toast.success(`Back to ${DEFAULT_PLACE.name}`)
    })
  }

  return (
    <div className="grid gap-3">
      <p className="text-meta flex flex-wrap items-center gap-x-2 gap-y-1">
        <MapPin className="size-4 text-text-accent" />
        <span className="text-body-strong min-w-0 break-words">{placeLabel(place)}</span>
        {!saved && <span className="text-muted-foreground">(default)</span>}
        {saved && (
          <Button type="button" variant="link" className="h-auto p-0 text-[13px]" onClick={reset} disabled={saving}>
            Back to {DEFAULT_PLACE.name}
          </Button>
        )}
      </p>
      <form onSubmit={search} className="flex gap-2" role="search">
        <label htmlFor={`${id}-q`} className="sr-only">
          City
        </label>
        <Input
          id={`${id}-q`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search a city"
          autoComplete="off"
          enterKeyHint="search"
          aria-describedby={problem ? `${id}-problem` : undefined}
          aria-invalid={problem ? true : undefined}
          className="h-11 flex-1 text-base md:h-9 md:text-sm"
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
        <ul className="grid gap-1" aria-label="Places found">
          {results.map((r) => (
            <li key={`${r.latitude},${r.longitude}`}>
              <button
                type="button"
                onClick={() => pick(r)}
                disabled={saving}
                className="press flex min-h-11 w-full items-center justify-between gap-3 rounded-lg border border-field-border bg-field px-3 py-2 text-left outline-none transition-colors hover:border-accent-500/50 focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60 md:min-h-9"
              >
                <span className="grid min-w-0">
                  <span className="text-body-strong truncate">{r.name}</span>
                  {r.region && <span className="text-caption truncate text-muted-foreground">{r.region}</span>}
                </span>
                {/* Long zones (America/Argentina/Buenos_Aires) wrap at the slashes instead of pushing the row wide. */}
                <span className="text-caption max-w-[45%] text-right wrap-anywhere text-muted-foreground">{r.timezone}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-caption text-muted-foreground">Looked up on Open-Meteo by the server; only the place you pick is saved.</p>
    </div>
  )
}
