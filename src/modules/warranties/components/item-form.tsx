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
import { amountToInput, CURRENCIES, parseAmount } from "@/modules/budget/lib/money"
import { formatDate, isIsoDay } from "../lib/dates"
import { DEFAULT_MONTHS, endsOnFor, MAX_MONTHS, MONTH_PRESETS, monthsLabel } from "../lib/period"
import type { ExpenseOption, LinkedFile, PeriodInput, WarrantyDetail } from "../schema"
import { createWarranty, updateWarranty } from "../server-actions"
import { ExpensePicker } from "./expense-picker"
import { FilesEditor } from "./files-editor"

type Length = { kind: "months"; months: number; custom: boolean } | { kind: "until" }

const chip = (on: boolean) =>
  cn(
    "text-small h-11 rounded-lg border px-3 outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 md:h-9",
    on ? "border-primary bg-primary text-primary-foreground" : "border-field-border bg-field text-muted-foreground hover:text-foreground",
  )

function initialLength(item: WarrantyDetail | null): Length {
  if (!item) return { kind: "months", months: DEFAULT_MONTHS, custom: false }
  if (item.warrantyMonths === null) return { kind: "until" }
  return { kind: "months", months: item.warrantyMonths, custom: !(MONTH_PRESETS as readonly number[]).includes(item.warrantyMonths) }
}

/** New purchase, or edit one (`item`). Saves on submit, then shows the purchase. */
export function ItemForm({ item, today, budget }: { item: WarrantyDetail | null; today: string; budget: boolean }) {
  const router = useRouter()
  const [name, setName] = useState(item?.name ?? "")
  const [shop, setShop] = useState(item?.shop ?? "")
  const [purchasedOn, setPurchasedOn] = useState(item?.purchasedOn ?? today)
  const [amount, setAmount] = useState(item?.price ? amountToInput(item.price.minor) : "")
  const [currency, setCurrency] = useState(item?.price?.currency ?? "CZK")
  const [length, setLength] = useState<Length>(initialLength(item))
  const [customMonths, setCustomMonths] = useState(item?.warrantyMonths && !(MONTH_PRESETS as readonly number[]).includes(item.warrantyMonths) ? String(item.warrantyMonths) : "")
  const [endsOn, setEndsOn] = useState(item && item.warrantyMonths === null ? item.endsOn : "")
  const [serial, setSerial] = useState(item?.serialNumber ?? "")
  const [notes, setNotes] = useState(item?.notes ?? "")
  const [expense, setExpense] = useState<ExpenseOption | null>(item?.transaction ?? null)
  const [files, setFiles] = useState<LinkedFile[]>([])
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<{ field: string; message: string } | null>(null)
  const [pending, start] = useTransition()
  const back = item ? `/app/warranties/${item.id}` : "/app/warranties"

  const validDay = isIsoDay(purchasedOn)
  const coveredUntil =
    length.kind === "months" ? (validDay && length.months >= 1 && length.months <= MAX_MONTHS ? endsOnFor(purchasedOn, length.months) : null) : isIsoDay(endsOn) ? endsOn : null

  function pickExpense(next: ExpenseOption | null) {
    setExpense(next)
    if (!next) return
    // Fill what's still empty; the date follows the expense unless it was changed by hand.
    if (!item || purchasedOn === item.purchasedOn) setPurchasedOn(next.occurredOn)
    if (!amount.trim()) {
      setAmount(amountToInput(next.amountMinor))
      setCurrency(next.currency)
    }
    if (!shop.trim() && next.note) setShop(next.note.replace(/\s*·\s*[\d\s.,]+\s[A-Z]{3}$/, "").slice(0, 120))
  }

  function period(): PeriodInput | null {
    if (length.kind === "until") return isIsoDay(endsOn) ? { kind: "until", endsOn } : null
    return { kind: "months", months: length.months }
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!name.trim()) return setError({ field: "name", message: "Give it a name, e.g. Dyson V12." })
    if (!validDay) return setError({ field: "purchasedOn", message: "Pick the day you bought it." })
    if (purchasedOn > today) return setError({ field: "purchasedOn", message: "The purchase can't be in the future." })
    const p = period()
    if (!p) return setError({ field: "period", message: "Pick the day the warranty ends." })
    if (p.kind === "until" && p.endsOn < purchasedOn) return setError({ field: "period", message: "The warranty can't end before the purchase." })
    let price: { minor: number; currency: string } | null = null
    if (amount.trim()) {
      const parsed = parseAmount(amount)
      if (!parsed || parsed.sign === "-") return setError({ field: "price", message: "Enter the price as a number, e.g. 12990." })
      price = { minor: parsed.minor, currency }
    }
    const common = { name, shop, purchasedOn, price, period: p, serialNumber: serial, notes, budgetTransactionId: expense?.id ?? null }
    start(async () => {
      const result = item
        ? await safeAction(() => updateWarranty({ id: item.id, ...common }))
        : await safeAction(() => createWarranty({ ...common, files: files.map((f) => ({ fileId: f.id, kind: f.kind })) }))
      if (!result.ok) return setError({ field: "form", message: result.error })
      toast.success(item ? "Saved" : `Added · covered until ${formatDate(result.value.endsOn)}`)
      router.push(`/app/warranties/${result.value.id}`, { transitionTypes: item ? NAV_BACK : NAV_FORWARD })
    })
  }

  const errorFor = (field: string) =>
    error?.field === field ? (
      <p id={`warranty-${field}-error`} role="alert" className="text-caption text-destructive">
        {error.message}
      </p>
    ) : null
  const invalid = (field: string) => ({
    "aria-invalid": error?.field === field || undefined,
    "aria-describedby": error?.field === field ? `warranty-${field}-error` : undefined,
  })
  const clear = (field: string) => {
    if (error?.field === field || error?.field === "form") setError(null)
  }

  return (
    <article className="mx-auto grid w-full max-w-2xl gap-4">
      <div className="flex min-h-9 min-w-0 items-center">
        <Link href={back} transitionTypes={NAV_BACK} className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "-ml-2.5 max-w-full text-muted-foreground")}>
          <ArrowLeft />
          <span className="truncate">{item ? item.name : "Warranties"}</span>
        </Link>
      </div>

      <form onSubmit={submit} noValidate className="glass grid gap-5 rounded-xl p-4 md:p-6" aria-label={item ? "Edit warranty" : "New warranty"}>
        <h1 className="text-card-title">{item ? "Edit warranty" : "New warranty"}</h1>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="What you bought">
            {(id) => (
              <>
                <Input
                  id={id}
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value)
                    clear("name")
                  }}
                  maxLength={120}
                  required
                  placeholder="e.g. Dyson V12"
                  autoComplete="off"
                  className="h-11 text-base md:h-9 md:text-sm"
                  {...invalid("name")}
                />
                {errorFor("name")}
              </>
            )}
          </Field>
          <Field label="Shop (optional)">
            {(id) => (
              <Input id={id} value={shop} onChange={(e) => setShop(e.target.value)} maxLength={120} placeholder="e.g. Alza" autoComplete="off" className="h-11 text-base md:h-9 md:text-sm" />
            )}
          </Field>
        </div>

        {budget && <ExpensePicker value={expense} onChange={pickExpense} />}

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Bought on">
            {(id) => (
              <>
                <input
                  id={id}
                  type="date"
                  value={purchasedOn}
                  max={today}
                  onChange={(e) => {
                    setPurchasedOn(e.target.value)
                    clear("purchasedOn")
                  }}
                  className={cn(fieldClass, "h-11 tabular-nums md:h-9 dark:[color-scheme:dark]")}
                  {...invalid("purchasedOn")}
                />
                {errorFor("purchasedOn")}
              </>
            )}
          </Field>
          <Field label="Price (optional)">
            {(id) => (
              <>
                <div className="flex gap-2">
                  <Input
                    id={id}
                    inputMode="decimal"
                    value={amount}
                    onChange={(e) => {
                      setAmount(e.target.value)
                      clear("price")
                    }}
                    placeholder="12990"
                    className="h-11 min-w-0 flex-1 tabular-nums md:h-9"
                    {...invalid("price")}
                  />
                  <select aria-label="Currency" value={currency} onChange={(e) => setCurrency(e.target.value)} className={cn(fieldClass, "h-11 w-24 md:h-9")}>
                    {CURRENCIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                {errorFor("price")}
              </>
            )}
          </Field>
        </div>

        <fieldset className="grid gap-2">
          <legend className="text-small mb-1.5 text-muted-foreground">Warranty</legend>
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="How long it's covered">
            {MONTH_PRESETS.map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={length.kind === "months" && !length.custom && length.months === m}
                onClick={() => {
                  setLength({ kind: "months", months: m, custom: false })
                  clear("period")
                }}
                className={cn(chip(length.kind === "months" && !length.custom && length.months === m), "tabular-nums")}
              >
                {monthsLabel(m)}
              </button>
            ))}
            <button
              type="button"
              role="radio"
              aria-checked={length.kind === "months" && length.custom}
              onClick={() => {
                const n = Number(customMonths)
                setLength({ kind: "months", months: Number.isInteger(n) && n >= 1 ? n : 18, custom: true })
                if (!customMonths) setCustomMonths("18")
                clear("period")
              }}
              className={chip(length.kind === "months" && length.custom)}
            >
              Other
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={length.kind === "until"}
              onClick={() => {
                setLength({ kind: "until" })
                if (!endsOn && coveredUntil) setEndsOn(coveredUntil)
                clear("period")
              }}
              className={chip(length.kind === "until")}
            >
              End date
            </button>
          </div>
          {length.kind === "months" && length.custom && (
            <div className="flex items-center gap-2">
              <label htmlFor="warranty-months" className="text-caption text-muted-foreground">
                Months
              </label>
              <Input
                id="warranty-months"
                inputMode="numeric"
                value={customMonths}
                onChange={(e) => {
                  const v = e.target.value.replace(/\D/g, "").slice(0, 3)
                  setCustomMonths(v)
                  const n = Number(v)
                  if (n >= 1 && n <= MAX_MONTHS) setLength({ kind: "months", months: n, custom: true })
                  clear("period")
                }}
                className="h-11 w-20 text-center tabular-nums md:h-9"
                {...invalid("period")}
              />
            </div>
          )}
          {length.kind === "until" && (
            <Field label="Last day covered">
              {(id) => (
                <input
                  id={id}
                  type="date"
                  value={endsOn}
                  min={validDay ? purchasedOn : undefined}
                  onChange={(e) => {
                    setEndsOn(e.target.value)
                    clear("period")
                  }}
                  className={cn(fieldClass, "h-11 tabular-nums md:h-9 dark:[color-scheme:dark]")}
                  {...invalid("period")}
                />
              )}
            </Field>
          )}
          {errorFor("period")}
          <p className="text-caption text-muted-foreground" role="status">
            {coveredUntil ? (
              <>
                Covered until <span className="text-foreground tabular-nums">{formatDate(coveredUntil)}</span>. 24 months is the Czech statutory warranty on new goods.
              </>
            ) : (
              "24 months is the Czech statutory warranty on new goods."
            )}
          </p>
        </fieldset>

        {!item && (
          <FilesEditor
            files={files}
            onBusy={setUploading}
            onAdd={(file, kind) => setFiles((list) => (list.some((f) => f.id === file.id) ? list : [...list, { ...file, kind }]))}
            onRemove={(file) => setFiles((list) => list.filter((f) => f.id !== file.id))}
            onKind={(file, kind) => setFiles((list) => list.map((f) => (f.id === file.id ? { ...f, kind } : f)))}
          />
        )}

        <Field label="Serial number (optional)">
          {(id) => (
            <Input
              id={id}
              value={serial}
              onChange={(e) => setSerial(e.target.value)}
              maxLength={100}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              className="h-11 font-mono text-base md:h-9 md:text-sm"
            />
          )}
        </Field>

        <Field label="Notes (optional)" hint="Extended warranty, where to send it, what's covered.">
          {(id) => (
            <textarea
              id={id}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={2000}
              rows={3}
              placeholder="e.g. Battery has its own 6-month warranty."
              className={cn(fieldClass, "field-sizing-content h-auto min-h-16 resize-none py-2 text-base leading-6 md:text-sm")}
            />
          )}
        </Field>

        {errorFor("form")}
        <div className="flex flex-wrap items-center gap-2 border-t border-hairline pt-4">
          <Button type="submit" size="lg" className="h-11 md:h-9" disabled={pending || uploading}>
            {item ? "Save changes" : "Add warranty"}
          </Button>
          <Link href={back} transitionTypes={NAV_BACK} className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "h-11 md:h-9")}>
            Cancel
          </Link>
        </div>
      </form>
    </article>
  )
}
