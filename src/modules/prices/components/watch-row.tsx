import Link from "next/link"
import { NAV_FORWARD } from "@/components/motion"
import { cn } from "@/lib/utils"
import type { PriceWatch } from "../schema"
import { ProductImage, WatchChip } from "./bits"

/** One watch: picture, name, shop and lowest price; the price and its change on the right. Opens its page. */
export function WatchRow({ watch }: { watch: PriceWatch }) {
  const unavailable = watch.status === "unavailable"
  const meta = [
    watch.shop,
    // Unavailable: the chip and the section already say so.
    !unavailable && watch.lowestLabel && watch.lowestLabel !== watch.priceLabel ? `lowest ${watch.lowestLabel}` : null,
  ]
    .filter(Boolean)
    .join(" · ")
  return (
    <li>
      <Link
        href={`/app/prices/${watch.id}`}
        transitionTypes={NAV_FORWARD}
        className={cn(
          "glass press flex min-h-16 items-center gap-3 rounded-xl p-2 pr-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:pr-4",
          !watch.active && "opacity-70",
        )}
      >
        <ProductImage src={watch.imageUrl} />
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="text-body-strong truncate">{watch.title}</span>
          <span className="text-caption flex min-w-0 items-center gap-1.5 text-muted-foreground">
            <WatchChip watch={watch} className="h-5 px-1.5 sm:hidden" />
            <span className="truncate">{meta}</span>
          </span>
        </span>
        <span className="grid shrink-0 justify-items-end gap-0.5">
          <span className={cn("text-body-strong tabular-nums", (unavailable || !watch.active) && "text-muted-foreground")}>{watch.priceLabel ?? "—"}</span>
          <WatchChip watch={watch} className="max-sm:hidden" />
        </span>
      </Link>
    </li>
  )
}
