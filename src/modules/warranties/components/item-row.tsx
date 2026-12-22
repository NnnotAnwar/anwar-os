import Link from "next/link"
import { Receipt } from "@/components/icons"
import { NAV_FORWARD } from "@/components/motion"
import { buttonVariants } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { formatMoney } from "@/modules/budget/lib/money"
import { rawHref } from "@/modules/files/lib/links"
import { formatDate } from "../lib/dates"
import type { WarrantyItem } from "../schema"
import { StatusChip, WarrantyIcon } from "./bits"

/**
 * One purchase: opens its page; the receipt opens in one tap from the row
 * ("Where's the receipt?"). `receiptLabel` spells it out in search results.
 */
export function ItemRow({ item, receiptLabel = false }: { item: WarrantyItem; receiptLabel?: boolean }) {
  const meta = [item.shop, item.price ? formatMoney(item.price.minor, item.price.currency) : null].filter(Boolean).join(" · ")
  return (
    <li className="glass flex min-h-16 items-center gap-1 rounded-xl p-1.5 pl-3 md:gap-2 md:pl-4">
      <Link
        href={`/app/warranties/${item.id}`}
        transitionTypes={NAV_FORWARD}
        className="press -my-1.5 -ml-3 flex min-h-16 min-w-0 flex-1 items-center gap-3 rounded-xl py-1.5 pl-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:-ml-4 md:pl-4"
      >
        <WarrantyIcon tone={item.status.tone} />
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="text-body-strong truncate">{item.name}</span>
          <span className="text-caption flex min-w-0 items-center gap-1.5 text-muted-foreground">
            {/* Phones: a plain "Until …" while all is well, the chip when something needs a look. */}
            {item.status.tone !== "active" && <StatusChip status={item.status} className="h-5 px-1.5 sm:hidden" />}
            <span className="truncate tabular-nums sm:hidden">
              {item.status.tone === "active"
                ? [`Until ${formatDate(item.endsOn)}`, item.shop].filter(Boolean).join(" · ")
                : item.status.tone === "expired"
                  ? [formatDate(item.endsOn), item.shop].filter(Boolean).join(" · ")
                  : meta || item.status.detail}
            </span>
            <span className="truncate tabular-nums max-sm:hidden">
              {item.status.detail}
              {meta && ` · ${meta}`}
            </span>
          </span>
        </span>
        <StatusChip status={item.status} className="max-sm:hidden" />
      </Link>
      {item.receipt &&
        (receiptLabel ? (
          <a
            href={rawHref(item.receipt.id, "inline")}
            target="_blank"
            rel="noopener"
            className={cn(buttonVariants({ variant: "outline", size: "lg" }), "h-11 shrink-0 md:h-9")}
            aria-label={`Open the receipt for ${item.name}`}
          >
            <Receipt />
            Receipt
          </a>
        ) : (
          <a
            href={rawHref(item.receipt.id, "inline")}
            target="_blank"
            rel="noopener"
            className={cn(buttonVariants({ variant: "ghost", size: "icon" }), "size-11 shrink-0 text-muted-foreground hover:text-foreground md:size-9")}
            aria-label={`Open the receipt for ${item.name}`}
            title="Receipt"
          >
            <Receipt />
          </a>
        ))}
    </li>
  )
}
