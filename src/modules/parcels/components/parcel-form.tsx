"use client"

import { useState, useTransition, type FormEvent } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Field, fieldClass } from "@/components/editor-fields"
import { ArrowLeft } from "@/components/icons"
import { NAV_BACK, NAV_FORWARD } from "@/components/motion"
import { Button, buttonVariants } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { safeAction } from "@/lib/optimistic"
import { cn } from "@/lib/utils"
import { carrierHints, carrierLabels, detectCarrier, normalizeNumber, NUMBER_SHAPE } from "../lib/carriers"
import { parcelCarriers, type ParcelCarrier, type ParcelDetail } from "../schema"
import { createParcel, updateParcel } from "../server-actions"

const chip = (on: boolean) =>
  cn(
    "grid h-auto min-h-11 content-center justify-items-start rounded-lg border px-3 py-1.5 text-left outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-9",
    on ? "border-primary bg-primary text-primary-foreground" : "border-field-border bg-field text-muted-foreground hover:text-foreground",
  )

/**
 * Track a parcel, or edit one (`parcel`). The carrier follows the number as
 * it's typed where its shape is reliable, until the owner picks one.
 * `autoCarriers`: the carriers this server tracks automatically.
 */
export function ParcelForm({ parcel, autoCarriers }: { parcel: ParcelDetail | null; autoCarriers: ParcelCarrier[] }) {
  const router = useRouter()
  const [number, setNumber] = useState(parcel?.numberLabel ?? "")
  const [label, setLabel] = useState(parcel?.label ?? "")
  const [picked, setPicked] = useState<ParcelCarrier | null>(parcel?.carrier ?? null)
  const [pickupPoint, setPickupPoint] = useState(parcel?.pickupPoint ?? "")
  const [pickupUntil, setPickupUntil] = useState(parcel?.pickupUntil ?? "")
  const [error, setError] = useState<{ field: string; message: string } | null>(null)
  const [pending, start] = useTransition()
  const back = parcel ? `/app/parcels/${parcel.id}` : "/app/parcels"

  const normalized = normalizeNumber(number)
  const detected = NUMBER_SHAPE.test(normalized) ? detectCarrier(normalized) : null
  const carrier: ParcelCarrier = picked ?? detected?.carrier ?? "other"
  const auto = autoCarriers.includes(carrier)

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!normalized) return setError({ field: "number", message: "Enter the tracking number." })
    if (!NUMBER_SHAPE.test(normalized)) return setError({ field: "number", message: "A tracking number is 4–40 letters and digits." })
    const fields = { number: normalized, label, carrier, pickupPoint, pickupUntil: pickupUntil || null }
    start(async () => {
      if (parcel) {
        const result = await safeAction(() => updateParcel({ id: parcel.id, ...fields }))
        if (!result.ok) return setError({ field: "form", message: result.error })
        toast.success("Saved")
        router.push(`/app/parcels/${parcel.id}`, { transitionTypes: NAV_BACK })
        return
      }
      const result = await safeAction(() => createParcel(fields))
      if (!result.ok) return setError({ field: "form", message: result.error })
      const { parcel: saved, duplicate } = result.value
      toast.success(duplicate ? "You're already tracking that one" : `Added · ${saved.statusLabel}`)
      router.push(`/app/parcels/${saved.id}`, { transitionTypes: NAV_FORWARD })
    })
  }

  const errorFor = (field: string) =>
    error?.field === field ? (
      <p id={`parcel-${field}-error`} role="alert" className="text-caption text-destructive">
        {error.message}
      </p>
    ) : null
  const invalid = (field: string) => ({
    "aria-invalid": error?.field === field || undefined,
    "aria-describedby": error?.field === field ? `parcel-${field}-error` : undefined,
  })

  const detectedHint = detected
    ? picked && picked !== detected.carrier
      ? `Looks like ${carrierLabels[detected.carrier]}, but you picked ${carrierLabels[picked]}.`
      : `Looks like ${carrierLabels[detected.carrier]}${detected.sure ? "" : " (a guess: change it below if it's wrong)"}.`
    : normalized.length >= 8 && !picked
      ? "Pick the carrier below: this number could be several."
      : undefined

  return (
    <article className="mx-auto grid w-full max-w-2xl gap-4">
      <div className="flex min-h-9 min-w-0 items-center">
        <Link href={back} transitionTypes={NAV_BACK} className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "-ml-2.5 max-w-full text-muted-foreground")}>
          <ArrowLeft />
          <span className="truncate">{parcel ? parcel.title : "Parcels"}</span>
        </Link>
      </div>

      <form onSubmit={submit} noValidate className="glass grid gap-5 rounded-xl p-4 md:p-6" aria-label={parcel ? "Edit parcel" : "Track a parcel"}>
        <h1 className="text-card-title">{parcel ? "Edit parcel" : "Track a parcel"}</h1>

        <Field label="Tracking number" hint={detectedHint}>
          {(id) => (
            <>
              <Input
                id={id}
                value={number}
                onChange={(e) => {
                  setNumber(e.target.value)
                  if (error?.field === "number" || error?.field === "form") setError(null)
                }}
                maxLength={60}
                required
                autoFocus={!parcel}
                placeholder="e.g. Z 123 4567 890"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                className="h-11 font-mono text-base tracking-wide md:h-9 md:text-sm"
                {...invalid("number")}
              />
              {errorFor("number")}
            </>
          )}
        </Field>

        <Field label="What's inside (optional)">
          {(id) => <Input id={id} value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} placeholder="e.g. New headphones" autoComplete="off" className="h-11 text-base md:h-9 md:text-sm" />}
        </Field>

        <fieldset className="grid gap-2">
          <legend className="text-small mb-1.5 text-muted-foreground">Carrier</legend>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4" role="radiogroup" aria-label="Carrier">
            {parcelCarriers.map((c) => (
              <button key={c} type="button" role="radio" aria-checked={carrier === c} onClick={() => setPicked(c)} className={chip(carrier === c)}>
                <span className="text-small font-medium">{carrierLabels[c]}</span>
                <span className={cn("text-caption", carrier === c ? "text-primary-foreground/80" : "text-muted-foreground")}>{carrierHints[c]}</span>
              </button>
            ))}
          </div>
          <p className="text-caption text-muted-foreground">
            {auto
              ? "Tracked automatically: the status and pickup point come from the carrier, and osbot tells you in Telegram when it changes."
              : "Tracked by hand: open the carrier's page to check, and mark it Arrived and Picked up here or in Telegram."}
          </p>
        </fieldset>

        <fieldset className="grid gap-3 border-t border-hairline pt-4">
          <legend className="sr-only">Pickup</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Pickup point (optional)" hint={auto ? "The carrier's own replaces it when it gives one." : undefined}>
              {(id) => (
                <Input
                  id={id}
                  value={pickupPoint}
                  onChange={(e) => setPickupPoint(e.target.value)}
                  maxLength={200}
                  placeholder="e.g. Z-BOX Anděl"
                  autoComplete="off"
                  className="h-11 text-base md:h-9 md:text-sm"
                />
              )}
            </Field>
            <Field label="Pick up by (optional)">
              {(id) => (
                <input
                  id={id}
                  type="date"
                  value={pickupUntil}
                  onChange={(e) => setPickupUntil(e.target.value)}
                  className={cn(fieldClass, "h-11 tabular-nums md:h-9 dark:[color-scheme:dark]")}
                />
              )}
            </Field>
          </div>
        </fieldset>

        {errorFor("form")}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="lg" className="h-11 md:h-9" disabled={pending}>
            {pending ? (parcel ? "Saving…" : "Checking…") : parcel ? "Save" : "Track it"}
          </Button>
          <Link href={back} transitionTypes={NAV_BACK} className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "h-11 md:h-9")}>
            Cancel
          </Link>
        </div>
      </form>
    </article>
  )
}
