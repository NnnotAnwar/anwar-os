import { Suspense } from "react"
import { TriangleAlertIcon } from "@/components/icons"
import { Skeleton } from "@/components/ui/skeleton"
import { loadCnbRates } from "../cnb-rates"
import { CurrencyConverterClient } from "./currency-converter-client"

/**
 * The ČNB currency converter. The rates are loaded and cached on the server
 * (../cnb-rates.ts); the conversion itself runs in the browser. Normally the
 * cached rates are part of the prerendered page; the skeleton shows only while
 * a cold cache is filled, and an unreachable ČNB gives a friendly note, never
 * a broken page.
 */
export function CurrencyConverter() {
  return (
    <Suspense fallback={<ConverterSkeleton />}>
      <LoadedConverter />
    </Suspense>
  )
}

async function LoadedConverter() {
  const rates = await loadCnbRates()
  if (!rates) return <RatesUnavailable />
  return <CurrencyConverterClient rates={rates} />
}

function RatesUnavailable() {
  return (
    <div role="status" className="glass flex items-start gap-3 rounded-xl p-4 sm:p-6">
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className="grid gap-1">
        <p className="text-sm font-medium">Rates are unavailable right now, try again later.</p>
        <p className="text-sm text-muted-foreground">
          The converter uses the Czech National Bank&apos;s official rates, and ČNB couldn&apos;t be reached just now.
        </p>
      </div>
    </div>
  )
}

function ConverterSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading ČNB rates"
      className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:items-start"
    >
      <div className="grid content-start gap-4">
        <FieldSkeleton />
        <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-end gap-2">
          <FieldSkeleton />
          <Skeleton className="size-11 md:size-10" />
          <FieldSkeleton />
        </div>
      </div>
      <div className="glass grid content-start gap-6 rounded-xl p-4 sm:p-6">
        <div className="grid gap-2">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-9 w-48" />
          <Skeleton className="h-3 w-64 max-w-full" />
        </div>
        <div className="grid gap-3">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-5 w-full" />
          ))}
        </div>
      </div>
    </div>
  )
}

function FieldSkeleton() {
  return (
    <div className="grid gap-1.5">
      <Skeleton className="h-4 w-16" />
      <Skeleton className="h-11 w-full md:h-10" />
    </div>
  )
}
