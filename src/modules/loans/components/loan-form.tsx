"use client"

import { useMemo, useRef, useState, useTransition, type FormEvent } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Field, fieldClass, Toggle } from "@/components/editor-fields"
import { ArrowLeft, Camera, Check, X } from "@/components/icons"
import { NAV_BACK, NAV_FORWARD } from "@/components/motion"
import { Button, buttonVariants } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { safeAction } from "@/lib/optimistic"
import { cn } from "@/lib/utils"
import { fold } from "@/modules/budget/lib/quick-add"
import { amountToInput, parseAmount } from "@/modules/budget/lib/money"
import { rawHref } from "@/modules/files/lib/links"
import { addDaysIso, formatDate } from "../lib/dates"
import { DEFAULT_REMIND_AFTER_DAYS, MAX_REMIND_AFTER_DAYS, REMINDER_TIME } from "../lib/reminders"
import { CURRENCIES, type LoanDetail, type LoanDirection } from "../schema"
import { createLoan, updateLoan } from "../server-actions"
import { uploadPhoto } from "./upload-photo"

export type PersonOption = { id: string; name: string }

const REMIND_PRESETS = [7, 14, 30]
const SUGGESTIONS = 6

const segment = (on: boolean) =>
  cn(
    "text-small h-11 flex-1 rounded-lg px-3 whitespace-nowrap text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 md:h-8",
    on && "segment-active text-foreground",
  )

const chip = (on: boolean) =>
  cn(
    "text-small h-11 rounded-lg border px-3 outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 md:h-9",
    on ? "border-primary bg-primary text-primary-foreground" : "border-field-border bg-field text-muted-foreground hover:text-foreground",
  )

/**
 * New entry, or edit one (`loan`). Who links to a People person when one is
 * picked or typed exactly; otherwise the name is kept as typed, and a new
 * entry can add it to People. Saves on submit, then shows the entry.
 */
export function LoanForm({
  loan,
  today,
  people,
  initialPersonId = null,
  initialDirection = "lent",
}: {
  loan: LoanDetail | null
  today: string
  people: PersonOption[]
  initialPersonId?: string | null
  initialDirection?: LoanDirection
}) {
  const router = useRouter()
  const initialPerson = people.find((p) => p.id === (loan?.personId ?? initialPersonId)) ?? null
  const [direction, setDirection] = useState<LoanDirection>(loan?.direction ?? initialDirection)
  const [money, setMoney] = useState(Boolean(loan?.amount))
  const [what, setWhat] = useState(loan?.what ?? "")
  const [amount, setAmount] = useState(loan?.amount ? amountToInput(loan.amount.minor) : "")
  const [currency, setCurrency] = useState(loan?.amount?.currency ?? "CZK")
  const [name, setName] = useState(loan?.name ?? initialPerson?.name ?? "")
  const [personId, setPersonId] = useState<string | null>(initialPerson?.id ?? null)
  const [whoFocused, setWhoFocused] = useState(false)
  const [addToPeople, setAddToPeople] = useState(false)
  const [startedOn, setStartedOn] = useState(loan?.startedOn ?? today)
  const [returnMode, setReturnMode] = useState<"remind" | "expected">(loan?.expectedOn ? "expected" : "remind")
  const [remindDays, setRemindDays] = useState(DEFAULT_REMIND_AFTER_DAYS)
  const [customDays, setCustomDays] = useState("")
  const [remindOn, setRemindOn] = useState(loan?.remindOn ?? "")
  const [expectedOn, setExpectedOn] = useState(loan?.expectedOn ?? "")
  const [note, setNote] = useState(loan?.note ?? "")
  const [photoFileId, setPhotoFileId] = useState<string | null>(loan?.photoFileId ?? null)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<{ field: string; message: string } | null>(null)
  const [pending, start] = useTransition()
  const photoInput = useRef<HTMLInputElement>(null)
  const back = loan ? `/app/loans/${loan.id}` : "/app/loans"

  const suggestions = useMemo(() => {
    const q = fold(name)
    if (!q || personId) return []
    return people.filter((p) => fold(p.name).split(" ").some((w) => w.startsWith(q)) || fold(p.name).startsWith(q)).slice(0, SUGGESTIONS)
  }, [name, personId, people])
  const linked = people.find((p) => p.id === personId) ?? null

  function typeName(value: string) {
    setName(value)
    const exact = people.filter((p) => fold(p.name) === fold(value))
    setPersonId(exact.length === 1 ? exact[0]!.id : null)
    clear("name")
  }

  function pick(person: PersonOption) {
    setName(person.name)
    setPersonId(person.id)
    setAddToPeople(false)
    clear("name")
  }

  async function pickPhoto(file: File) {
    setUploading(true)
    clear("photo")
    try {
      const uploaded = await uploadPhoto(file)
      setPhotoFileId(uploaded.id)
    } catch (e) {
      setError({ field: "photo", message: e instanceof Error ? e.message : "The photo wasn't uploaded. Try again." })
    } finally {
      setUploading(false)
    }
  }

  function addCustom() {
    const n = Number(customDays.trim())
    if (!Number.isInteger(n) || n < 1 || n > MAX_REMIND_AFTER_DAYS) {
      return setError({ field: "remind", message: `Enter a whole number of days from 1 to ${MAX_REMIND_AFTER_DAYS}.` })
    }
    setRemindDays(n)
    setCustomDays("")
  }

  // When osbot will remind, as the form stands.
  const reminderDay =
    returnMode === "expected" ? expectedOn || null : loan ? remindOn || null : startedOn ? addDaysIso(startedOn, remindDays) : null

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!name.trim() && !personId) return setError({ field: "name", message: "Say who it is." })
    let value: { minor: number; currency: string } | null = null
    if (money) {
      const parsed = parseAmount(amount)
      if (!parsed || parsed.sign === "-" || parsed.minor === 0) return setError({ field: "amount", message: "Enter the amount, e.g. 500." })
      value = { minor: parsed.minor, currency }
    } else if (!what.trim()) {
      return setError({ field: "what", message: "Say what it is, e.g. Drill." })
    }
    if (!startedOn) return setError({ field: "startedOn", message: "Pick the day it changed hands." })
    if (startedOn > today) return setError({ field: "startedOn", message: "That day is still to come." })
    if (returnMode === "expected" && !expectedOn) return setError({ field: "expectedOn", message: "Pick the day it should come back." })
    if (returnMode === "expected" && expectedOn < startedOn) return setError({ field: "expectedOn", message: "That's before it changed hands." })
    if (uploading) return setError({ field: "photo", message: "Wait for the photo to finish uploading." })
    const common = { direction, what: what.trim(), amount: value, personId, name: name.trim(), startedOn, note, photoFileId }
    start(async () => {
      const result = loan
        ? await safeAction(() => updateLoan({
            id: loan.id,
            ...common,
            expectedOn: returnMode === "expected" ? expectedOn : null,
            ...(returnMode === "remind" && remindOn ? { remindOn } : {}),
          }))
        : await safeAction(() => createLoan({
            ...common,
            addToPeople: !personId && addToPeople,
            expectedOn: returnMode === "expected" ? expectedOn : null,
            remindAfterDays: returnMode === "remind" ? remindDays : undefined,
          }))
      if (!result.ok) return setError({ field: "form", message: result.error })
      toast.success(loan ? "Saved" : `Saved · reminder ${formatDate(result.value.remindOn)}`)
      router.push(`/app/loans/${result.value.id}`, { transitionTypes: loan ? NAV_BACK : NAV_FORWARD })
    })
  }

  const errorFor = (field: string) =>
    error?.field === field ? (
      <p id={`loan-${field}-error`} role="alert" className="text-caption text-destructive">
        {error.message}
      </p>
    ) : null
  const invalid = (field: string) => ({
    "aria-invalid": error?.field === field || undefined,
    "aria-describedby": error?.field === field ? `loan-${field}-error` : undefined,
  })
  function clear(field: string) {
    if (error?.field === field || error?.field === "form") setError(null)
  }
  const dateClass = cn(fieldClass, "h-11 tabular-nums md:h-9 dark:[color-scheme:dark]")

  return (
    <article className="mx-auto grid w-full max-w-2xl gap-4">
      <div className="flex min-h-9 min-w-0 items-center">
        <Link href={back} transitionTypes={NAV_BACK} className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "-ml-2.5 max-w-full text-muted-foreground max-sm:h-11")}>
          <ArrowLeft />
          <span className="truncate">{loan ? loan.title : "Lent & borrowed"}</span>
        </Link>
      </div>

      <form onSubmit={submit} noValidate className="glass grid gap-5 rounded-xl p-4 md:p-6" aria-label={loan ? "Edit entry" : "New entry"}>
        <h1 className="text-card-title">{loan ? "Edit" : "Lend or borrow"}</h1>

        <div className="segmented w-full sm:w-fit" role="radiogroup" aria-label="Lent or borrowed">
          {(
            [
              ["lent", "I lent"],
              ["borrowed", "I borrowed"],
            ] as const
          ).map(([d, label]) => (
            <button key={d} type="button" role="radio" aria-checked={direction === d} onClick={() => setDirection(d)} className={segment(direction === d)}>
              {label}
            </button>
          ))}
        </div>

        <Field label={direction === "lent" ? "To whom" : "From whom"}>
          {(id) => (
            <div className="grid gap-2">
              <div className="relative">
                <Input
                  id={id}
                  value={name}
                  onChange={(e) => typeName(e.target.value)}
                  onFocus={() => setWhoFocused(true)}
                  onBlur={() => setTimeout(() => setWhoFocused(false), 150)}
                  maxLength={120}
                  placeholder={people.length ? "A name, or pick from People" : "A name"}
                  autoComplete="off"
                  autoFocus={!loan && !initialPerson}
                  className={cn("h-11 text-base md:h-9 md:text-sm", linked && "pr-9")}
                  {...invalid("name")}
                />
                {linked && <Check className="absolute top-1/2 right-3 size-4 -translate-y-1/2 text-text-accent" aria-label="In People" />}
              </div>
              {whoFocused && suggestions.length > 0 && (
                <div className="flex flex-wrap gap-1.5" aria-label="People">
                  {suggestions.map((p) => (
                    <button key={p.id} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(p)} className={chip(false)}>
                      {p.name}
                    </button>
                  ))}
                </div>
              )}
              {linked ? (
                <p className="text-caption flex items-center gap-1.5 text-muted-foreground">
                  In People: shows on {linked.name.split(/\s+/)[0]}&apos;s page.
                  <button
                    type="button"
                    onClick={() => setPersonId(null)}
                    className="text-text-accent underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    Unlink
                  </button>
                </p>
              ) : (
                name.trim() &&
                !loan &&
                // While People has names that fit, offer those first.
                suggestions.length === 0 && (
                  <Toggle checked={addToPeople} onChange={setAddToPeople} label={`Also add “${name.trim()}” to People`} description="So it shows on their page." />
                )
              )}
              {errorFor("name")}
            </div>
          )}
        </Field>

        <fieldset className="grid gap-3">
          <legend className="sr-only">What</legend>
          <div className="segmented w-full sm:w-fit" role="radiogroup" aria-label="A thing or money">
            <button type="button" role="radio" aria-checked={!money} onClick={() => setMoney(false)} className={segment(!money)}>
              A thing
            </button>
            <button type="button" role="radio" aria-checked={money} onClick={() => setMoney(true)} className={segment(money)}>
              Money
            </button>
          </div>
          {money && (
            <Field label="Amount">
              {(id) => (
                <>
                  <div className="flex gap-2">
                    <Input
                      id={id}
                      inputMode="decimal"
                      value={amount}
                      onChange={(e) => {
                        setAmount(e.target.value)
                        clear("amount")
                      }}
                      placeholder="500"
                      className="h-11 min-w-0 flex-1 text-base tabular-nums md:h-9 md:text-sm"
                      {...invalid("amount")}
                    />
                    <select aria-label="Currency" value={currency} onChange={(e) => setCurrency(e.target.value)} className={cn(fieldClass, "h-11 w-24 md:h-9")}>
                      {[...new Set([currency, ...CURRENCIES])].map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  {errorFor("amount")}
                </>
              )}
            </Field>
          )}
          <Field label={money ? "What for (optional)" : "What"}>
            {(id) => (
              <>
                <Input
                  id={id}
                  value={what}
                  onChange={(e) => {
                    setWhat(e.target.value)
                    clear("what")
                  }}
                  maxLength={200}
                  placeholder={money ? "e.g. Concert tickets" : "e.g. Drill, the book “Piranesi”"}
                  autoComplete="off"
                  className="h-11 text-base md:h-9 md:text-sm"
                  {...invalid("what")}
                />
                {errorFor("what")}
              </>
            )}
          </Field>
        </fieldset>

        <Field label={direction === "lent" ? "Lent on" : "Borrowed on"}>
          {(id) => (
            <>
              <input
                id={id}
                type="date"
                value={startedOn}
                max={today}
                onChange={(e) => {
                  setStartedOn(e.target.value)
                  clear("startedOn")
                }}
                className={dateClass}
                {...invalid("startedOn")}
              />
              {errorFor("startedOn")}
            </>
          )}
        </Field>

        <fieldset className="grid gap-3">
          <legend className="text-small mb-1.5 text-muted-foreground">When should it come back?</legend>
          <div className="segmented w-full sm:w-fit" role="radiogroup" aria-label="Return">
            <button type="button" role="radio" aria-checked={returnMode === "remind"} onClick={() => setReturnMode("remind")} className={segment(returnMode === "remind")}>
              {loan ? "Remind me on" : "Remind me after"}
            </button>
            <button type="button" role="radio" aria-checked={returnMode === "expected"} onClick={() => setReturnMode("expected")} className={segment(returnMode === "expected")}>
              Agreed day
            </button>
          </div>
          {returnMode === "remind" && !loan && (
            <>
              <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="Days after">
                {[...new Set([...REMIND_PRESETS, remindDays])]
                  .sort((a, b) => a - b)
                  .map((d) => (
                    <button
                      key={d}
                      type="button"
                      role="radio"
                      aria-checked={remindDays === d}
                      onClick={() => {
                        setRemindDays(d)
                        clear("remind")
                      }}
                      className={cn(chip(remindDays === d), "tabular-nums")}
                    >
                      {d} days
                    </button>
                  ))}
                <Input
                  inputMode="numeric"
                  value={customDays}
                  onChange={(e) => setCustomDays(e.target.value.replace(/\D/g, ""))}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault()
                      addCustom()
                    }
                  }}
                  onBlur={() => customDays && addCustom()}
                  placeholder="Other"
                  aria-label="Other number of days"
                  maxLength={3}
                  className="h-11 w-20 text-center text-base tabular-nums md:h-9 md:text-sm"
                  {...invalid("remind")}
                />
              </div>
              {errorFor("remind")}
            </>
          )}
          {returnMode === "remind" && loan && (
            <input type="date" aria-label="Reminder day" value={remindOn} onChange={(e) => setRemindOn(e.target.value)} className={dateClass} />
          )}
          {returnMode === "expected" && (
            <>
              <input
                type="date"
                aria-label="Back by"
                value={expectedOn}
                min={startedOn || undefined}
                onChange={(e) => {
                  setExpectedOn(e.target.value)
                  clear("expectedOn")
                }}
                className={dateClass}
                {...invalid("expectedOn")}
              />
              {errorFor("expectedOn")}
            </>
          )}
          <p className="text-caption text-muted-foreground" role="status">
            {reminderDay ? `osbot reminds you in Telegram on ${formatDate(reminderDay)} at ${REMINDER_TIME}, with Returned and “in a week”.` : "Pick a day."}
          </p>
        </fieldset>

        <Field label="Note (optional)">
          {(id) => (
            <textarea
              id={id}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={2000}
              rows={2}
              placeholder="e.g. With the case and two batteries."
              className={cn(fieldClass, "field-sizing-content h-auto min-h-16 resize-none py-2 text-base leading-6 md:text-sm")}
            />
          )}
        </Field>

        <div className="grid gap-2">
          <span className="text-small text-muted-foreground">Photo (optional)</span>
          <div className="flex flex-wrap items-center gap-3">
            {photoFileId && (
              // eslint-disable-next-line @next/next/no-img-element -- a presigned redirect, not an optimizable asset
              <img src={rawHref(photoFileId, "inline")} alt="" className="size-16 rounded-lg bg-muted object-cover ring-1 ring-foreground/10" />
            )}
            <Button type="button" variant="outline" className="h-11 md:h-9" disabled={uploading} onClick={() => photoInput.current?.click()}>
              <Camera />
              {uploading ? "Uploading…" : photoFileId ? "Change photo" : "Add a photo"}
            </Button>
            {photoFileId && (
              <Button type="button" variant="ghost" className="h-11 md:h-9" disabled={uploading} onClick={() => setPhotoFileId(null)}>
                <X />
                Remove
              </Button>
            )}
            <input
              ref={photoInput}
              type="file"
              accept="image/*"
              className="sr-only"
              tabIndex={-1}
              aria-hidden
              onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ""
                if (file) void pickPhoto(file)
              }}
            />
          </div>
          {errorFor("photo")}
        </div>

        {errorFor("form")}
        <div className="flex flex-wrap items-center gap-2 border-t border-hairline pt-4">
          <Button type="submit" size="lg" className="h-11 md:h-9" disabled={pending || uploading}>
            {loan ? "Save changes" : "Save"}
          </Button>
          <Link href={back} transitionTypes={NAV_BACK} className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "h-11 md:h-9")}>
            Cancel
          </Link>
        </div>
      </form>
    </article>
  )
}
