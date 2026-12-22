"use client"

import { useEffect, useRef, useState, useTransition, type FormEvent } from "react"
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
import { amountToInput, CURRENCIES, parseAmount } from "@/modules/budget/lib/money"
import { categoryLabels, defaultRemindDays } from "../lib/categories"
import { formatDate, isIsoDay, parts } from "../lib/dates"
import { addInterval, nextYearlyFrom, unitLabel } from "../lib/schedule"
import type { Template } from "../lib/templates"
import { maintenanceCategories, maintenanceUnits, MAX_REMIND_DAYS, type ItemDetail, type MaintenanceCategory, type MaintenanceUnit, type Schedule } from "../schema"
import { createItem, updateItem } from "../server-actions"
import { CATEGORY_ICONS } from "./bits"

const REMIND_PRESETS = [0, 1, 3, 7, 14, 30, 45, 60]
const kinds = [
  ["interval", "Repeats"],
  ["yearly", "Same date yearly"],
  ["once", "One-off"],
] as const

const chip = (on: boolean) =>
  cn(
    "text-small h-11 rounded-lg border px-3 outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 md:h-9",
    on ? "border-primary bg-primary text-primary-foreground" : "border-field-border bg-field text-muted-foreground hover:text-foreground",
  )

const remindLabel = (d: number) => (d === 0 ? "On the day" : d === 1 ? "1 day" : `${d} days`)

/** New item (optionally from a template), or edit one (`item`). Saves on submit, then shows the item. */
export function ItemForm({ item, template, today }: { item: ItemDetail | null; template: Template | null; today: string }) {
  const router = useRouter()
  const seed = item ?? null
  const [category, setCategory] = useState<MaintenanceCategory>(seed?.category ?? template?.category ?? "home")
  const [title, setTitle] = useState(seed?.title ?? template?.title ?? "")
  const initialSchedule: Schedule = seed?.schedule ?? template?.schedule ?? { kind: "interval", every: 1, unit: "year" }
  const [kind, setKind] = useState<Schedule["kind"]>(initialSchedule.kind)
  const [every, setEvery] = useState(String(initialSchedule.kind === "interval" ? initialSchedule.every : 1))
  const [unit, setUnit] = useState<MaintenanceUnit>(initialSchedule.kind === "interval" ? initialSchedule.unit : "year")
  const fixedTemplateDate = template?.date === "fixed" && initialSchedule.kind === "yearly" ? nextYearlyFrom(today, initialSchedule.month, initialSchedule.day) : ""
  const [dueOn, setDueOn] = useState(seed?.dueOn ?? fixedTemplateDate)
  const [lastDoneOn, setLastDoneOn] = useState("")
  const [remindDays, setRemindDays] = useState(seed?.remindDays ?? template?.remindDays ?? defaultRemindDays[category])
  const [remindTouched, setRemindTouched] = useState(Boolean(seed || template))
  const [custom, setCustom] = useState("")
  const [amount, setAmount] = useState(seed?.cost ? amountToInput(seed.cost.minor) : "")
  const [currency, setCurrency] = useState(seed?.cost?.currency ?? "CZK")
  const [link, setLink] = useState(seed?.link ?? template?.link ?? "")
  const [notes, setNotes] = useState(seed?.notes ?? template?.notes ?? "")
  const [error, setError] = useState<{ field: string; message: string } | null>(null)
  const [pending, start] = useTransition()
  const dateInput = useRef<HTMLInputElement>(null)
  const back = item ? `/app/maintenance/${item.id}` : "/app/maintenance"
  const wantsLast = !item && template?.date === "last"

  // A template whose date is personal opens with that date ready to pick.
  useEffect(() => {
    if (template && template.date !== "fixed") dateInput.current?.focus({ preventScroll: true })
  }, [template])

  function pickCategory(next: MaintenanceCategory) {
    setCategory(next)
    if (!remindTouched) setRemindDays(defaultRemindDays[next])
  }

  const everyN = Number(every)
  const everyValid = Number.isInteger(everyN) && everyN >= 1 && everyN <= 999
  // An interval counted from the last time: the next due date it gives.
  const computedDue = kind === "interval" && !dueOn && lastDoneOn && isIsoDay(lastDoneOn) && everyValid ? addInterval(lastDoneOn, everyN, unit) : null

  function schedule(): Schedule | null {
    if (kind === "once") return { kind }
    if (kind === "interval") return everyValid ? { kind, every: everyN, unit } : null
    if (!dueOn) return null
    const { month, day } = parts(dueOn)
    return { kind, month, day }
  }

  function addCustom() {
    const n = Number(custom.trim())
    if (!Number.isInteger(n) || n < 0 || n > MAX_REMIND_DAYS) {
      return setError({ field: "remind", message: `Enter a whole number of days from 0 to ${MAX_REMIND_DAYS}.` })
    }
    setRemindDays(n)
    setRemindTouched(true)
    setCustom("")
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!title.trim()) return setError({ field: "title", message: "Give it a name, e.g. Boiler service." })
    if (kind === "interval" && !everyValid) return setError({ field: "every", message: "Repeat every 1 to 999." })
    if (kind !== "interval" && !dueOn) return setError({ field: "dueOn", message: "Pick the date it's due." })
    if (kind === "interval" && !dueOn && !lastDoneOn) return setError({ field: "dueOn", message: "Pick the next due date, or when it was last done." })
    if (lastDoneOn && lastDoneOn > today) return setError({ field: "lastDoneOn", message: "The last time can't be in the future." })
    let cost: { minor: number; currency: string } | null = null
    if (amount.trim()) {
      const parsed = parseAmount(amount)
      if (!parsed || parsed.sign === "-") return setError({ field: "cost", message: "Enter the cost as a number, e.g. 1500." })
      cost = { minor: parsed.minor, currency }
    }
    const sched = schedule()!
    const common = { title, category, schedule: sched, remindDays, cost, link, notes }
    start(async () => {
      const result = item
        ? await safeAction(() => updateItem({ id: item.id, ...common, dueOn: dueOn || undefined }))
        : await safeAction(() => createItem({ ...common, dueOn: dueOn || undefined, lastDoneOn: lastDoneOn || undefined, template: template?.id ?? null }))
      if (!result.ok) return setError({ field: "form", message: result.error })
      toast.success(item ? "Saved" : `Added · due ${formatDate(result.value.dueOn)}`)
      router.push(`/app/maintenance/${result.value.id}`, { transitionTypes: item ? NAV_BACK : NAV_FORWARD })
    })
  }

  const errorFor = (field: string) =>
    error?.field === field ? (
      <p id={`maintenance-${field}-error`} role="alert" className="text-caption text-destructive">
        {error.message}
      </p>
    ) : null
  const invalid = (field: string) => ({
    "aria-invalid": error?.field === field || undefined,
    "aria-describedby": error?.field === field ? `maintenance-${field}-error` : undefined,
  })
  const clear = (field: string) => {
    if (error?.field === field || error?.field === "form") setError(null)
  }

  const dateField = (label: string, hint?: string) => (
    <Field label={label} hint={hint}>
      {(id) => (
        <>
          <input
            ref={wantsLast ? undefined : dateInput}
            id={id}
            type="date"
            value={dueOn}
            onChange={(e) => {
              setDueOn(e.target.value)
              clear("dueOn")
            }}
            className={cn(fieldClass, "h-11 tabular-nums md:h-9 dark:[color-scheme:dark]")}
            {...invalid("dueOn")}
          />
          {errorFor("dueOn")}
        </>
      )}
    </Field>
  )

  return (
    <article className="mx-auto grid w-full max-w-2xl gap-4">
      <div className="flex min-h-9 min-w-0 items-center">
        <Link href={back} transitionTypes={NAV_BACK} className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "-ml-2.5 max-w-full text-muted-foreground")}>
          <ArrowLeft />
          <span className="truncate">{item ? item.title : "Maintenance"}</span>
        </Link>
      </div>

      <form onSubmit={submit} noValidate className="glass grid gap-5 rounded-xl p-4 md:p-6" aria-label={item ? "Edit chore" : "New chore"}>
        <div className="grid gap-1">
          <h1 className="text-card-title">{item ? "Edit chore" : template ? "Add from template" : "New chore"}</h1>
          {template && template.date !== "fixed" && !item && (
            <p className="text-meta text-muted-foreground">
              <span className="text-foreground">Pick your date:</span> {template.dateHint}
            </p>
          )}
        </div>

        <fieldset className="grid gap-2">
          <legend className="text-small mb-1.5 text-muted-foreground">Category</legend>
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Category">
            {maintenanceCategories.map((c) => {
              const Icon = CATEGORY_ICONS[c]
              return (
                <button key={c} type="button" role="radio" aria-checked={category === c} onClick={() => pickCategory(c)} className={cn(chip(category === c), "flex items-center gap-1.5")}>
                  <Icon className="size-4" aria-hidden />
                  {categoryLabels[c]}
                </button>
              )
            })}
          </div>
        </fieldset>

        <Field label="Name">
          {(id) => (
            <>
              <Input
                id={id}
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value)
                  clear("title")
                }}
                maxLength={80}
                required
                placeholder="e.g. Boiler service"
                autoComplete="off"
                className="h-11 text-base md:h-9 md:text-sm"
                {...invalid("title")}
              />
              {errorFor("title")}
            </>
          )}
        </Field>

        <fieldset className="grid gap-3">
          <legend className="text-small mb-1.5 text-muted-foreground">Schedule</legend>
          <div className="segmented w-full sm:w-fit" role="radiogroup" aria-label="How it repeats">
            {kinds.map(([k, label]) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={kind === k}
                onClick={() => {
                  setKind(k)
                  setError(null)
                }}
                className={cn(
                  "text-small h-11 flex-1 rounded-lg px-3 whitespace-nowrap text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 md:h-8",
                  kind === k && "segment-active text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>

          {kind === "interval" && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <label htmlFor="maintenance-every" className="text-meta text-muted-foreground">
                  Every
                </label>
                <Input
                  id="maintenance-every"
                  inputMode="numeric"
                  value={every}
                  onChange={(e) => {
                    setEvery(e.target.value.replace(/\D/g, "").slice(0, 3))
                    clear("every")
                  }}
                  className="h-11 w-16 text-center tabular-nums md:h-9"
                  {...invalid("every")}
                />
                <select
                  aria-label="Unit"
                  value={unit}
                  onChange={(e) => setUnit(e.target.value as MaintenanceUnit)}
                  className={cn(fieldClass, "h-11 w-auto md:h-9")}
                >
                  {maintenanceUnits.map((u) => (
                    <option key={u} value={u}>
                      {unitLabel(everyValid ? everyN : 2, u)}
                    </option>
                  ))}
                </select>
                <span className="text-caption text-muted-foreground">from the last time it&apos;s done</span>
              </div>
              {errorFor("every")}
              <div className="grid gap-4 sm:grid-cols-2">
                {!item && (
                  <Field label="Last done (optional)">
                    {(id) => (
                      <>
                        <input
                          ref={wantsLast ? dateInput : undefined}
                          id={id}
                          type="date"
                          value={lastDoneOn}
                          max={today}
                          onChange={(e) => {
                            setLastDoneOn(e.target.value)
                            clear("lastDoneOn")
                          }}
                          className={cn(fieldClass, "h-11 tabular-nums md:h-9 dark:[color-scheme:dark]")}
                          {...invalid("lastDoneOn")}
                        />
                        {errorFor("lastDoneOn")}
                      </>
                    )}
                  </Field>
                )}
                {dateField(item ? "Next due" : "Next due (or leave empty)", item ? undefined : "Empty: counted from the last time.")}
              </div>
              {computedDue && (
                <p className="text-caption text-foreground" role="status">
                  Next due {formatDate(computedDue)}.
                </p>
              )}
            </>
          )}
          {kind === "yearly" && dateField("Next due", "It comes back on the same day every year.")}
          {kind === "once" && dateField("Due on")}
        </fieldset>

        <fieldset className="grid gap-2">
          <legend className="text-small mb-1.5 text-muted-foreground">Telegram reminder</legend>
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Days before it's due">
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
                    setRemindTouched(true)
                    clear("remind")
                  }}
                  className={cn(chip(remindDays === d), "tabular-nums")}
                >
                  {remindLabel(d)}
                </button>
              ))}
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor="maintenance-custom-days" className="text-caption text-muted-foreground">
              Other
            </label>
            <Input
              id="maintenance-custom-days"
              inputMode="numeric"
              value={custom}
              onChange={(e) => setCustom(e.target.value.replace(/\D/g, ""))}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault()
                  addCustom()
                }
              }}
              onBlur={() => custom && addCustom()}
              placeholder="21"
              maxLength={3}
              className="h-11 w-20 text-center tabular-nums md:h-9"
              {...invalid("remind")}
            />
            <span className="text-caption text-muted-foreground">days before</span>
          </div>
          {errorFor("remind")}
          <p className="text-caption text-muted-foreground">
            osbot sends a card at 10:00 {remindDays > 0 ? `${remindDays} ${remindDays === 1 ? "day" : "days"} before and on the due day` : "on the due day"}, with
            Done and Snooze.
          </p>
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Usual cost (optional)">
            {(id) => (
              <>
                <div className="flex gap-2">
                  <Input
                    id={id}
                    inputMode="decimal"
                    value={amount}
                    onChange={(e) => {
                      setAmount(e.target.value)
                      clear("cost")
                    }}
                    placeholder="1500"
                    className="h-11 min-w-0 flex-1 tabular-nums md:h-9"
                    {...invalid("cost")}
                  />
                  <select aria-label="Currency" value={currency} onChange={(e) => setCurrency(e.target.value)} className={cn(fieldClass, "h-11 w-24 md:h-9")}>
                    {CURRENCIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                {errorFor("cost")}
              </>
            )}
          </Field>
          <Field label="Link (optional)">
            {(id) => (
              <Input
                id={id}
                type="url"
                inputMode="url"
                value={link}
                onChange={(e) => setLink(e.target.value)}
                placeholder="https://"
                autoComplete="off"
                className="h-11 text-base md:h-9 md:text-sm"
              />
            )}
          </Field>
        </div>

        <Field label="Notes (optional)" hint="Who does it, what to bring, the rule to remember.">
          {(id) => (
            <textarea
              id={id}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={2000}
              rows={3}
              placeholder="e.g. Ask for the flue check at the same visit."
              className={cn(fieldClass, "field-sizing-content h-auto min-h-16 resize-none py-2 text-base leading-6 md:text-sm")}
            />
          )}
        </Field>

        {errorFor("form")}
        <div className="flex flex-wrap items-center gap-2 border-t border-hairline pt-4">
          <Button type="submit" size="lg" className="h-11 md:h-9" disabled={pending}>
            {item ? "Save changes" : "Add chore"}
          </Button>
          <Link href={back} transitionTypes={NAV_BACK} className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "h-11 md:h-9")}>
            Cancel
          </Link>
        </div>
      </form>
    </article>
  )
}
