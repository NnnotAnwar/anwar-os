"use client"

import { useId, useState, useTransition } from "react"
import { MapPin, Search, X } from "@/components/icons"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { Place } from "@/modules/weather/lib/places"
import { findPlaces } from "@/modules/weather/server-actions"
import { MAX_DESTINATIONS, type TripDestination } from "../schema"
import { safeAction } from "@/lib/optimistic"

const same = (a: Place, b: Place) => a.latitude === b.latitude && a.longitude === b.longitude

/**
 * The trip's destinations, in order: a city search through the weather
 * module's geocoder (Open-Meteo, asked by the server), so each destination
 * comes with what the forecast needs.
 */
export function DestinationPicker({ value, onChange }: { value: TripDestination[]; onChange: (next: TripDestination[]) => void }) {
  const id = useId()
  const [query, setQuery] = useState("")
  const [results, setResults] = useState<Place[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [searching, start] = useTransition()
  const full = value.length >= MAX_DESTINATIONS

  function search() {
    start(async () => {
      const res = await safeAction(() => findPlaces(query))
      if (!res.ok) {
        setResults(null)
        return setProblem(res.error)
      }
      setProblem(res.value.length ? null : `No place called “${query.trim()}”. Check the spelling, or try a bigger town nearby.`)
      setResults(res.value)
    })
  }

  function pick(place: Place) {
    if (!value.some((d) => same(d, place))) onChange([...value, place])
    setResults(null)
    setQuery("")
  }

  return (
    <fieldset className="grid gap-2">
      <legend className="text-small mb-1.5 text-muted-foreground">Destinations</legend>
      {value.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label="Destinations">
          {value.map((d) => (
            <li key={`${d.latitude},${d.longitude}`} className="flex h-11 items-center gap-1.5 rounded-lg bg-field pr-1 pl-3 md:h-9">
              <MapPin className="size-4 shrink-0 text-text-accent" />
              <span className="text-body max-w-48 truncate" title={d.region ? `${d.name}, ${d.region}` : d.name}>
                {d.name}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-9 text-muted-foreground md:size-7"
                onClick={() => onChange(value.filter((x) => !same(x, d)))}
                aria-label={`Remove ${d.name}`}
              >
                <X />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {!full && (
        <div className="flex gap-2">
          <label htmlFor={`${id}-q`} className="sr-only">
            Add a city
          </label>
          <Input
            id={`${id}-q`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              // Enter searches; it must not submit the trip form.
              if (e.key === "Enter") {
                e.preventDefault()
                if (query.trim().length >= 2) search()
              }
            }}
            placeholder={value.length ? "Add another city" : "Search a city, e.g. Lisbon"}
            autoComplete="off"
            enterKeyHint="search"
            aria-invalid={problem ? true : undefined}
            className="h-11 flex-1 text-base md:h-9 md:text-sm"
          />
          <Button type="button" variant="outline" className="h-11 md:h-9" onClick={search} disabled={searching || query.trim().length < 2}>
            <Search />
            {searching ? "Searching…" : "Search"}
          </Button>
        </div>
      )}
      {problem && (
        <p className="text-caption text-destructive" role="alert">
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
                className="press flex min-h-11 w-full items-center justify-between gap-3 rounded-lg border border-field-border bg-field px-3 py-2 text-left outline-none transition-colors hover:border-accent-500/50 focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-9"
              >
                <span className="grid min-w-0">
                  <span className="text-body-strong truncate">{r.name}</span>
                  {r.region && <span className="text-caption truncate text-muted-foreground">{r.region}</span>}
                </span>
                <span className="text-caption max-w-[45%] text-right wrap-anywhere text-muted-foreground">{r.timezone}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-caption text-muted-foreground">For the forecast there. Looked up on Open-Meteo by the server.</p>
    </fieldset>
  )
}
