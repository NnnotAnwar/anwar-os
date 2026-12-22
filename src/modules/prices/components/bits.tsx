"use client"

import { useEffect, useRef, useState } from "react"
import { Tag } from "@/components/icons"
import { cn } from "@/lib/utils"
import { formatPercent } from "../lib/format"
import type { Availability, PriceWatch } from "../schema"

// Small pieces shared by the list and the watch page.

/**
 * The product's picture on a white tile (shop photos assume white), or a
 * tinted tile with a tag when there's none or it fails to load. Third-party
 * images: no referrer, so shops don't learn where they were watched from.
 */
export function ProductImage({ src, className }: { src: string; className?: string }) {
  const [failed, setFailed] = useState<string | null>(null)
  const img = useRef<HTMLImageElement>(null)

  // An image that failed before hydration never fires onError for React.
  useEffect(() => {
    const el = img.current
    if (el && el.complete && el.naturalWidth === 0) setFailed(src)
  }, [src])

  const frame = cn("flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-lg", className)
  if (!src || failed === src) {
    return (
      <span aria-hidden className={cn(frame, "bg-secondary text-text-accent")}>
        <Tag className="size-1/2 max-h-6 max-w-6" />
      </span>
    )
  }
  return (
    <span aria-hidden className={cn(frame, "border border-hairline bg-white p-1")}>
      {/* eslint-disable-next-line @next/next/no-img-element -- any shop's CDN; next/image would need every host allow-listed */}
      <img
        ref={img}
        src={src}
        alt=""
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailed(src)}
        className="size-full object-contain"
      />
    </span>
  )
}

const pill = "inline-flex h-6 shrink-0 items-center rounded-md px-2 whitespace-nowrap tabular-nums"

export const availabilityLabels: Record<Availability, string> = {
  in_stock: "In stock",
  out_of_stock: "Out of stock",
  preorder: "Pre-order",
  unknown: "",
}

/** The state that matters most: unavailable, stopped, out of stock, or the change since watching began. */
export function WatchChip({ watch, className }: { watch: Pick<PriceWatch, "active" | "status" | "availability" | "changePercent">; className?: string }) {
  // The type style sits outside cn(): tailwind-merge reads `text-caption` as a colour.
  if (!watch.active) return <span className={`text-caption ${cn(pill, "bg-track text-muted-foreground", className)}`}>Stopped</span>
  if (watch.status === "unavailable") return <span className={`text-caption ${cn(pill, "bg-warning-surface text-warning-text", className)}`}>Check manually</span>
  if (watch.status === "pending") return <span className={`text-caption ${cn(pill, "bg-track text-muted-foreground", className)}`}>Checking…</span>
  if (watch.availability === "out_of_stock") return <span className={`text-caption ${cn(pill, "bg-track text-muted-foreground", className)}`}>Out of stock</span>
  const change = watch.changePercent
  if (change === null || change === 0) return null
  return (
    <span
      className={`text-caption ${cn(pill, change < 0 ? "bg-emerald-500/15 font-semibold text-emerald-700 dark:text-emerald-300" : "bg-error-surface text-destructive", className)}`}
      title="Since you started watching"
    >
      {formatPercent(change)}
    </span>
  )
}
