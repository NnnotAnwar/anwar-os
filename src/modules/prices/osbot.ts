import "server-only"
import { and, desc, eq, inArray, isNotNull, lt } from "drizzle-orm"
import { z } from "zod"
import { asViewer } from "@/core/auth"
import { pricesPoints as p, pricesWatches as w } from "@/db/schema"
import { deliveredKeys, recordDeliveries } from "@/modules/osbot/deliveries"
import { checkDue, PricesInputError, resumeWatch, stopWatch, watchHref } from "./actions"
import { formatDelta, formatPrice } from "./lib/format"
import { hostOf, shopName } from "./lib/shops"
import { isLowest, type AlertReason } from "./lib/watch"

// What osbot needs from the price watch: the background run (POST
// prices/check every few minutes: the due pages, politely), the alert cards
// ("🏷 Sony WH-1000XM6 · 7 990 Kč (−1 000, lowest so far) · Alza"), each sent
// once per new price (osbot_deliveries kind "price", key
// `<watch id>:<history point id>`), and ⏸ Stop watching / ▶ Resume from a
// card. Runs inside actAs(owner) (the osbot API wrapper), so RLS scopes
// everything to the owner. Adding a watch from Telegram goes through capture
// ("🏷 Watch price", /watch): src/modules/osbot/capture.ts.

function baseUrl() {
  return (process.env.BETTER_AUTH_URL ?? "").replace(/\/+$/, "")
}

/** `<watch id>:<point id>`. */
export const ALERT_KEY = /^([0-9a-f-]{36}):([0-9a-f-]{36})$/i

export type PriceAlert = {
  id: string
  key: string
  reason: AlertReason
  title: string
  shop: string
  /** "7 990 Kč". */
  priceLabel: string
  /** "−1 000" against the price before; null for the first price in that currency. */
  deltaLabel: string | null
  /** No earlier price was lower. */
  lowest: boolean
  /** "8 000 Kč" for a target alert. */
  targetLabel: string | null
  /** The product page (↗ Open). */
  url: string
  /** The watch in the app, with the chart. */
  appUrl: string
}

/** Alert cards not sent yet. Nothing is marked sent until alerts/ack. */
export async function alertsDue(): Promise<{ items: PriceAlert[] }> {
  const rows = await asViewer((tx) =>
    tx
      .select({
        id: w.id,
        title: w.title,
        url: w.url,
        shop: w.shop,
        targetMinor: w.targetMinor,
        reason: w.alertReason,
        pointId: p.id,
        at: p.observedAt,
        priceMinor: p.priceMinor,
        currency: p.currency,
      })
      .from(w)
      .innerJoin(p, eq(p.id, w.alertPointId))
      .where(and(eq(w.active, true), isNotNull(w.alertPointId))),
  )
  const keyOf = (r: (typeof rows)[number]) => `${r.id}:${r.pointId}`
  const sent = await deliveredKeys("price", rows.map(keyOf))
  const items: PriceAlert[] = []
  for (const row of rows) {
    if (sent.has(keyOf(row)) || !row.reason) continue
    const earlier = await asViewer((tx) =>
      tx
        .select({ minor: p.priceMinor })
        .from(p)
        .where(and(eq(p.watchId, row.id), eq(p.currency, row.currency), lt(p.observedAt, row.at)))
        .orderBy(desc(p.observedAt))
        .limit(2000),
    )
    const before = earlier[0]?.minor ?? null
    items.push({
      id: row.id,
      key: keyOf(row),
      reason: row.reason,
      title: row.title || hostOf(row.url),
      shop: row.shop || shopName(row.url),
      priceLabel: formatPrice(row.priceMinor, row.currency),
      deltaLabel: before !== null && before !== row.priceMinor ? formatDelta(row.priceMinor - before, row.currency) : null,
      lowest: isLowest(row.priceMinor, earlier.map((e) => e.minor)),
      targetLabel: row.reason === "target" && row.targetMinor !== null ? formatPrice(row.targetMinor, row.currency) : null,
      url: row.url,
      appUrl: `${baseUrl()}${watchHref(row.id)}`,
    })
  }
  return { items }
}

export const ackAlertsInput = z.object({
  keys: z.array(z.string().regex(ALERT_KEY, "Expected <watch id>:<point id>.")).min(1).max(200),
})

/** Records cards as sent. Keys of watches the owner can't see are skipped; repeats are no-ops. */
export async function ackAlerts({ keys }: z.infer<typeof ackAlertsInput>): Promise<{ acked: number }> {
  const idOf = (key: string) => ALERT_KEY.exec(key)![1]!
  const ids = [...new Set(keys.map(idOf))]
  const visible = await asViewer((tx) => tx.select({ id: w.id }).from(w).where(inArray(w.id, ids)))
  const mine = new Set(visible.map((v) => v.id))
  return { acked: await recordDeliveries("price", keys.filter((k) => mine.has(idOf(k)))) }
}

export const watchIdFromBotInput = z.object({ id: z.uuid() })

export type BotWatchState = { id: string; title: string; active: boolean; url: string; appUrl: string }

const state = (watch: { id: string; title: string; active: boolean; url: string }): BotWatchState => ({
  id: watch.id,
  title: watch.title,
  active: watch.active,
  url: watch.url,
  appUrl: `${baseUrl()}${watchHref(watch.id)}`,
})

/** ⏸ Stop watching from a card. */
export async function stopFromBot({ id }: z.infer<typeof watchIdFromBotInput>): Promise<BotWatchState> {
  return state(await stopWatch(id))
}

/** ▶ Resume after a ⏸ Stop. */
export async function resumeFromBot({ id }: z.infer<typeof watchIdFromBotInput>): Promise<BotWatchState> {
  return state(await resumeWatch(id))
}

/** The background run. */
export async function checkFromBot() {
  return checkDue()
}

export { PricesInputError }
