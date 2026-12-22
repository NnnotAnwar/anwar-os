"use client"

import { useState, useTransition, type FormEvent } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Field, fieldClass, Toggle } from "@/components/editor-fields"
import { ArrowLeft } from "@/components/icons"
import { NAV_BACK, NAV_FORWARD } from "@/components/motion"
import { Button, buttonVariants } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { safeAction } from "@/lib/optimistic"
import { cn } from "@/lib/utils"
import { amountToInput, CURRENCIES, parseAmount } from "@/modules/budget/lib/money"
import { addDaysIso, daysBetween, lengthLabel } from "../lib/dates"
import { statusFromDates, statusLabels } from "../lib/status"
import { cleanTag, MAX_TAG_CHARS, slugTag, TAG_SHAPE } from "../lib/tag"
import { MAX_TRIP_DAYS, tripStatuses, type TripDestination, type TripDetail, type TripStatus } from "../schema"
import { createTrip, updateTrip } from "../server-actions"
import { DestinationPicker } from "./destination-picker"

/** New trip, or edit one (`trip`). Saves on submit, then shows the trip. */
export function TripForm({ trip, baseCurrency, today }: { trip: TripDetail | null; baseCurrency: string; today: string }) {
  const router = useRouter()
  const [name, setName] = useState(trip?.name ?? "")
  const [destinations, setDestinations] = useState<TripDestination[]>(trip?.destinations ?? [])
  const [startsOn, setStartsOn] = useState(trip?.startsOn ?? "")
  const [endsOn, setEndsOn] = useState(trip?.endsOn ?? "")
  const [status, setStatus] = useState<TripStatus | null>(trip?.statusSet ?? null)
  const [notes, setNotes] = useState(trip?.notes ?? "")
  const [amount, setAmount] = useState(trip?.plannedBudgetMinor != null ? amountToInput(trip.plannedBudgetMinor) : "")
  const [currency, setCurrency] = useState(trip?.plannedCurrency ?? baseCurrency)
  // A new trip's tag follows its name until the owner types one.
  const [tag, setTag] = useState(trip?.budgetTag ?? "")
  const [tagTouched, setTagTouched] = useState(Boolean(trip))
  const [inCalendar, setInCalendar] = useState(trip ? trip.calendarEventId !== null : true)
  const [error, setError] = useState<{ field: string; message: string } | null>(null)
  const [pending, start] = useTransition()
  const back = trip ? `/app/trips/${trip.id}` : "/app/trips"
  const shownTag = tagTouched ? tag : slugTag(name || "trip")
  const auto = startsOn && endsOn && startsOn <= endsOn ? statusFromDates(startsOn, endsOn, today) : null
  const currencies = [...new Set([baseCurrency, ...CURRENCIES, currency])]

  function changeStart(value: string) {
    // Keep the length when the trip moves; a first start date makes it one day.
    if (startsOn && endsOn && value && startsOn <= endsOn) setEndsOn(addDaysIso(value, daysBetween(startsOn, endsOn)))
    else if (value && (!endsOn || endsOn < value)) setEndsOn(value)
    setStartsOn(value)
    if (error?.field === "dates") setError(null)
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!name.trim())
      return setError({
        field: "name",
        message: "Give the trip a name, e.g. Lisbon.",
      })
    if (!startsOn || !endsOn)
      return setError({
        field: "dates",
        message: "Pick the first and the last day of the trip.",
      })
    if (endsOn < startsOn)
      return setError({
        field: "dates",
        message: "The trip can't end before it starts.",
      })
    if (daysBetween(startsOn, endsOn) >= MAX_TRIP_DAYS)
      return setError({
        field: "dates",
        message: "A trip lasts up to a year.",
      })
    const parsed = amount.trim() ? parseAmount(amount) : null
    if (amount.trim() && !parsed)
      return setError({
        field: "budget",
        message: "Enter the budget as a number, e.g. 25000.",
      })
    const cleaned = cleanTag(shownTag)
    if (!TAG_SHAPE.test(cleaned))
      return setError({
        field: "tag",
        message: "A tag is one word: letters, digits, - and _.",
      })
    const payload = {
      name,
      destinations,
      startsOn,
      endsOn,
      status,
      notes,
      plannedBudgetMinor: parsed ? parsed.minor : null,
      plannedCurrency: parsed ? currency : null,
      ...(tagTouched || trip ? { budgetTag: cleaned } : {}),
      inCalendar,
    }
    start(async () => {
      const result = trip ? await safeAction(() => updateTrip({ id: trip.id, ...payload })) : await safeAction(() => createTrip(payload))
      if (!result.ok) return setError({ field: "form", message: result.error })
      toast.success(trip ? "Trip saved" : "Trip added")
      router.push(`/app/trips/${result.value.id}`, {
        transitionTypes: trip ? NAV_BACK : NAV_FORWARD,
      })
    })
  }

  const errorFor = (field: string) =>
    error?.field === field ? (
      <p id={`trip-${field}-error`} role="alert" className="text-caption text-destructive">
        {error.message}
      </p>
    ) : null
  const invalid = (field: string) => ({
    "aria-invalid": error?.field === field || undefined,
    "aria-describedby": error?.field === field ? `trip-${field}-error` : undefined,
  })

  return (
    <article className="mx-auto grid w-full max-w-2xl gap-4">
      <div className="flex min-h-9 min-w-0 items-center">
        <Link
          href={back}
          transitionTypes={NAV_BACK}
          className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "-ml-2.5 max-w-full text-muted-foreground")}
        >
          <ArrowLeft />
          <span className="truncate">{trip ? trip.name : "Trips"}</span>
        </Link>
      </div>

      <form onSubmit={submit} noValidate className="glass grid gap-5 rounded-xl p-4 md:p-6" aria-label={trip ? "Edit trip" : "New trip"}>
        <h1 className="text-card-title">{trip ? "Edit trip" : "New trip"}</h1>

        <Field label="Name">
          {(id) => (
            <>
              <Input
                id={id}
                value={name}
                onChange={(e) => {
                  setName(e.target.value)
                  if (error?.field === "name") setError(null)
                }}
                maxLength={80}
                required
                placeholder="e.g. Lisbon in May"
                autoComplete="off"
                className="h-11 text-base md:h-9 md:text-sm"
                {...invalid("name")}
              />
              {errorFor("name")}
            </>
          )}
        </Field>

        <DestinationPicker value={destinations} onChange={setDestinations} />

        <div className="grid gap-2">
          <div className="grid grid-cols-2 gap-3">
            <Field label="First day">
              {(id) => (
                <input
                  id={id}
                  type="date"
                  value={startsOn}
                  onChange={(e) => changeStart(e.target.value)}
                  required
                  className={cn(fieldClass, "h-11 min-w-0 tabular-nums md:h-9 dark:[color-scheme:dark]")}
                  {...invalid("dates")}
                />
              )}
            </Field>
            <Field label="Last day">
              {(id) => (
                <input
                  id={id}
                  type="date"
                  value={endsOn}
                  min={startsOn || undefined}
                  onChange={(e) => {
                    setEndsOn(e.target.value)
                    if (error?.field === "dates") setError(null)
                  }}
                  required
                  className={cn(fieldClass, "h-11 min-w-0 tabular-nums md:h-9 dark:[color-scheme:dark]")}
                  {...invalid("dates")}
                />
              )}
            </Field>
          </div>
          {errorFor("dates") ??
            (startsOn && endsOn && startsOn <= endsOn && <p className="text-caption text-muted-foreground">{lengthLabel(startsOn, endsOn)}</p>)}
        </div>

        <fieldset className="grid gap-2">
          <legend className="text-small mb-1.5 text-muted-foreground">Status</legend>
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Status">
            {[null, ...tripStatuses].map((s) => (
              <button
                key={s ?? "auto"}
                type="button"
                role="radio"
                aria-checked={status === s}
                onClick={() => setStatus(s)}
                className={cn(
                  "text-small h-11 rounded-lg border px-3 outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 md:h-9",
                  status === s
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-field-border bg-field text-muted-foreground hover:text-foreground",
                )}
              >
                {s ? statusLabels[s] : "From the dates"}
              </button>
            ))}
          </div>
          <p className="text-caption text-muted-foreground">
            {status === null
              ? `Planned before the first day, ongoing during the trip, done after it${auto ? ` (now: ${statusLabels[auto].toLowerCase()})` : ""}.`
              : "Set by hand: it stays like this whatever the dates."}
          </p>
        </fieldset>

        <div className="grid gap-2">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3">
            <Field label="Budget (optional)">
              {(id) => (
                <Input
                  id={id}
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => {
                    setAmount(e.target.value)
                    if (error?.field === "budget") setError(null)
                  }}
                  placeholder="e.g. 25000"
                  autoComplete="off"
                  className="h-11 text-base tabular-nums md:h-9 md:text-sm"
                  {...invalid("budget")}
                />
              )}
            </Field>
            <Field label="Currency">
              {(id) => (
                <select
                  id={id}
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                  className={cn(fieldClass, "h-11 w-24 md:h-9 dark:[color-scheme:dark]")}
                >
                  {currencies.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          </div>
          {errorFor("budget")}
        </div>

        <Field
          label="Budget tag"
          hint={`Expenses tagged #${shownTag || "tag"} in Budget count as this trip's (the expense bot takes "250 dinner #${shownTag || "tag"}").`}
        >
          {(id) => (
            <>
              <div className="relative">
                <span className="text-body pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground">#</span>
                <Input
                  id={id}
                  value={shownTag}
                  onChange={(e) => {
                    setTagTouched(true)
                    setTag(cleanTag(e.target.value.replace(/\s+/g, "-")))
                    if (error?.field === "tag") setError(null)
                  }}
                  maxLength={MAX_TAG_CHARS}
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  className="h-11 pl-7 text-base md:h-9 md:text-sm"
                  {...invalid("tag")}
                />
              </div>
              {errorFor("tag")}
            </>
          )}
        </Field>

        <Field label="Notes (optional)">
          {(id) => (
            <textarea
              id={id}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={5000}
              rows={3}
              placeholder="Ideas, who's coming, what to book…"
              className={cn(fieldClass, "field-sizing-content h-auto min-h-20 resize-none py-2 text-base leading-6 md:text-sm")}
            />
          )}
        </Field>

        <Toggle
          checked={inCalendar}
          onChange={setInCalendar}
          label="Show in Calendar"
          description="An all-day span over the trip's days. It follows the trip's dates."
        />

        {errorFor("form")}
        <div className="flex flex-wrap items-center gap-2 border-t border-hairline pt-4">
          <Button type="submit" size="lg" className="h-11 md:h-9" disabled={pending}>
            {trip ? "Save changes" : "Add trip"}
          </Button>
          <Link href={back} transitionTypes={NAV_BACK} className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "h-11 md:h-9")}>
            Cancel
          </Link>
        </div>
      </form>
    </article>
  )
}
