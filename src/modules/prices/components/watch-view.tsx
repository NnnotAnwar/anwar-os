"use client"

import { useState, useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { ArrowLeft, ArrowUpRight, ArrowsClockwise, Bell, ChartLine, Gift, Pause, Play, Trash2, WarningCircle } from "@/components/icons"
import { pendingRemovals } from "@/components/list/pending"
import { NAV_BACK } from "@/components/motion"
import { Button, buttonVariants } from "@/components/ui/button"
import { safeAction } from "@/lib/optimistic"
import { removeWithUndo } from "@/lib/undo-toast"
import { cn } from "@/lib/utils"
import { amountToInput, parseAmount } from "@/modules/budget/lib/money"
import { formatDateTime, formatDay } from "../lib/dates"
import { formatPercent, formatPrice } from "../lib/format"
import { BLOCKED_HOURS, OK_HOURS } from "../lib/watch"
import type { AlertMode, WatchDetail } from "../schema"
import { checkWatch, deleteWatch, resumeWatch, stopWatch, updateWatch } from "../server-actions"
import { AlertModePicker } from "./alert-mode-picker"
import { availabilityLabels, ProductImage, WatchChip } from "./bits"
import { PriceChart } from "./price-chart"

const currencyLabel = (currency: string | undefined) => (currency === "CZK" ? "Kč" : currency)

/** One watch: the price and its change, the chart, the lowest price, alerts, Check now / Stop / Delete. */
export function WatchView({ watch, timeZone }: { watch: WatchDetail; timeZone: string }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const unavailable = watch.status === "unavailable"

  function act(fn: () => Promise<{ ok: true; value: WatchDetail } | { ok: false; error: string }>, done: (w: WatchDetail) => string) {
    start(async () => {
      const result = await safeAction(fn)
      if (!result.ok) return void toast.error(result.error)
      toast.success(done(result.value))
    })
  }

  function remove() {
    const id = watch.id
    removeWithUndo({
      message: `“${watch.title}” deleted`,
      hide: () => {
        pendingRemovals.add(id)
        router.push("/app/prices", { transitionTypes: NAV_BACK })
      },
      restore: () => {
        pendingRemovals.remove(id)
        router.push(`/app/prices/${id}`)
      },
      commit: () => deleteWatch({ id }),
    })
  }

  const checked = watch.checkedAt ? `Checked ${formatDateTime(watch.checkedAt, timeZone)}` : "Not checked yet"
  return (
    <article className="mx-auto grid w-full max-w-2xl grid-cols-[minmax(0,1fr)] gap-4">
      <div className="flex min-h-9 items-center gap-1">
        <Link href="/app/prices" transitionTypes={NAV_BACK} className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "-ml-2.5 text-muted-foreground max-sm:h-11")}>
          <ArrowLeft />
          Price watch
        </Link>
        <div className="ml-auto flex items-center gap-1">
          <Button
            variant="ghost"
            size="lg"
            className="h-11 md:h-9"
            disabled={pending}
            onClick={() => act(() => checkWatch({ id: watch.id }), (w) => (w.priceLabel && w.status === "ok" ? `Checked · ${w.priceLabel}` : "Checked"))}
          >
            <ArrowsClockwise className={cn(pending && "animate-spin")} />
            <span className="max-sm:sr-only">Check now</span>
          </Button>
          <Button variant="ghost" size="icon" className="size-11 md:size-9" onClick={remove} aria-label="Delete watch">
            <Trash2 />
          </Button>
        </div>
      </div>

      <section className="glass grid grid-cols-[minmax(0,1fr)] gap-4 rounded-xl p-4 [--glass-shadow:var(--shadow-glass-lg)] md:p-6" aria-labelledby="watch-title">
        <div className="flex items-start gap-3">
          <ProductImage src={watch.imageUrl} className="size-16 md:size-20" />
          <div className="grid min-w-0 flex-1 gap-1">
            <p className="text-eyebrow text-text-accent">{watch.shop}</p>
            <h1 id="watch-title" className="text-card-title break-words md:text-xl">
              {watch.title}
            </h1>
          </div>
        </div>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-2">
          <p className={cn("text-greeting tabular-nums", (unavailable || !watch.active) && "text-muted-foreground")}>{watch.priceLabel ?? "—"}</p>
          <WatchChip watch={watch} />
          {watch.status === "ok" && availabilityLabels[watch.availability] && watch.availability !== "out_of_stock" && (
            <span className="text-meta text-muted-foreground">{availabilityLabels[watch.availability]}</span>
          )}
        </div>
        {unavailable && (
          <div className="grid gap-1 rounded-lg bg-warning-surface p-3" role="status">
            <p className="text-meta flex items-center gap-1.5 font-semibold text-warning-text">
              <WarningCircle className="size-4 shrink-0" />
              Price unavailable — check manually
            </p>
            <p className="text-caption text-muted-foreground">
              {watch.reasonLabel} It&apos;s tried again every {watch.reason === "blocked" || watch.reason === "robots" ? `${BLOCKED_HOURS[0] / 24} days or so` : "day or so"},
              without working around it.
              {watch.priceLabel && ` The last price seen was ${watch.priceLabel}.`}
            </p>
          </div>
        )}
        <dl className="grid grid-cols-2 gap-3 border-t border-hairline pt-4">
          <div className="grid gap-0.5">
            <dt className="text-caption text-muted-foreground">Lowest</dt>
            <dd className="text-body-strong tabular-nums">
              {watch.lowestLabel ?? "—"}
              {watch.lowest && <span className="text-caption block font-normal text-muted-foreground">{formatDay(watch.lowest.at, timeZone)}</span>}
            </dd>
          </div>
          <div className="grid gap-0.5">
            <dt className="text-caption text-muted-foreground">Since you started</dt>
            <dd className="text-body tabular-nums">
              {watch.changePercent !== null ? formatPercent(watch.changePercent) : "—"}
              {watch.first && (
                <span className="text-caption block text-muted-foreground">
                  from {formatPrice(watch.first.minor, watch.first.currency)}, {formatDay(watch.first.at, timeZone)}
                </span>
              )}
            </dd>
          </div>
        </dl>
        <a
          href={watch.url}
          target="_blank"
          rel="noopener noreferrer"
          className="text-meta flex min-h-11 w-fit max-w-full items-center gap-1.5 text-text-accent underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-8"
        >
          <span className="truncate">{watch.url.replace(/^https?:\/\/(www\.)?/, "")}</span>
          <ArrowUpRight className="size-3.5 shrink-0" />
        </a>
        {watch.giftId && (
          <p className="text-caption -mt-2 flex items-center gap-1.5 text-muted-foreground">
            <Gift className="size-3.5 shrink-0" />
            A gift idea in People: its price follows this watch.
          </p>
        )}
      </section>

      {watch.points.length > 0 && watch.price && (
        <section aria-labelledby="history-title" className="glass grid gap-3 rounded-xl p-4 md:p-6">
          <h2 id="history-title" className="text-card-title flex items-center gap-2">
            <ChartLine className="size-4 text-text-accent" />
            Price history
          </h2>
          <PriceChart points={watch.points} currency={watch.price.currency} targetMinor={watch.alertMode === "target" ? watch.targetMinor : null} until={watch.checkedAt} timeZone={timeZone} />
        </section>
      )}

      <AlertsCard watch={watch} />

      <section className="glass grid gap-3 rounded-xl p-4 md:p-6" aria-label="Watching">
        <p className="text-meta text-muted-foreground">
          {watch.active
            ? `${checked}. Checked every ${OK_HOURS[0]}–${OK_HOURS[1]} hours${watch.status === "ok" ? `; next around ${formatDateTime(watch.nextCheckAt, timeZone)}` : ""}.`
            : `${checked}. Stopped: not checked and no alerts until you resume it.`}
        </p>
        <div>
          {watch.active ? (
            <Button variant="outline" size="lg" className="h-11 md:h-9" disabled={pending} onClick={() => act(() => stopWatch({ id: watch.id }), () => "Stopped watching")}>
              <Pause />
              Stop watching
            </Button>
          ) : (
            <Button size="lg" className="h-11 md:h-9" disabled={pending} onClick={() => act(() => resumeWatch({ id: watch.id }), () => "Watching again")}>
              <Play />
              Resume
            </Button>
          )}
        </div>
      </section>
    </article>
  )
}

function AlertsCard({ watch }: { watch: WatchDetail }) {
  const [mode, setMode] = useState<AlertMode>(watch.alertMode)
  const [target, setTarget] = useState(watch.targetMinor !== null ? amountToInput(watch.targetMinor) : "")
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const parsedTarget = target.trim() ? parseAmount(target) : null
  const changed = mode !== watch.alertMode || (mode === "target" && parsedTarget?.minor !== watch.targetMinor)

  function save() {
    if (mode === "target" && (!parsedTarget || parsedTarget.minor <= 0)) return setError("Enter the target price as a number, e.g. 7500.")
    setError(null)
    start(async () => {
      const result = await safeAction(() => updateWatch({ id: watch.id, alertMode: mode, ...(mode === "target" ? { targetMinor: parsedTarget!.minor } : {}) }))
      if (!result.ok) return setError(result.error)
      toast.success("Alerts saved")
    })
  }

  const describe =
    watch.alertMode === "target" && watch.targetLabel
      ? `When it's ${watch.targetLabel} or less.`
      : watch.alertMode === "stock"
        ? "When it's back in stock."
        : "When the price drops, or it's back in stock."
  return (
    <section aria-labelledby="alerts-title" className="glass grid gap-3 rounded-xl p-4 md:p-6">
      <div className="grid gap-1">
        <h2 id="alerts-title" className="text-card-title flex items-center gap-2">
          <Bell className="size-4 text-text-accent" />
          Telegram alerts
        </h2>
        <p className="text-caption text-muted-foreground">{describe} Once per new price, from osbot.</p>
      </div>
      <AlertModePicker mode={mode} onMode={setMode} target={target} onTarget={setTarget} currencyLabel={currencyLabel(watch.price?.currency)} idPrefix="edit" />
      {error && (
        <p role="alert" className="text-meta rounded-lg bg-error-surface px-3 py-2 text-destructive">
          {error}
        </p>
      )}
      {changed && (
        <div>
          <Button size="lg" className="h-11 md:h-9" disabled={pending} onClick={save}>
            Save
          </Button>
        </div>
      )}
    </section>
  )
}
