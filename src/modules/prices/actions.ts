import "server-only"
import { and, asc, count, desc, eq, inArray, lte, ne, or, sql, type SQL } from "drizzle-orm"
import { z } from "zod"
import { asViewer } from "@/core/auth"
import { defineAction } from "@/core/module"
import { hasModule, runModuleAction } from "@/core/module-actions"
import type { Tx } from "@/db"
import { pricesPoints as p, pricesWatches as w } from "@/db/schema"
import { foldedLike, likeContains } from "@/lib/sql-like"
import { checkUrl } from "@/modules/links/url-guard"
import { checkPage, type PageCheck } from "./fetch"
import { formatPrice, percentChange } from "./lib/format"
import { canonicalUrl, hostOf, shopName } from "./lib/shops"
import { alertFor, FRESH_MINUTES, MAX_WATCHES, needsPoint, nextCheckAt, reasonLabels, statusAfter, type Observation } from "./lib/watch"
import {
  createWatchInput,
  giftWatchesInput,
  listWatchesInput,
  unwatchGiftInput,
  updateWatchInput,
  watchGiftInput,
  watchIdInput,
  type AddResult,
  type GiftWatch,
  type Price,
  type PricePoint,
  type PriceWatch,
  type WatchDetail,
  type WatchesList,
} from "./schema"

/** A message the UI and the bot can show as is (missing watch, bad link, too many watches…). */
export class PricesInputError extends Error {}

export type WatchRow = typeof w.$inferSelect

/** How much of the history a watch keeps and shows. */
const HISTORY_DAYS = 730
/** One background run: at most this many pages, one per shop, within this time. */
export const CHECKS_PER_RUN = 4
const RUN_BUDGET_MS = 30_000
/** A due watch is claimed for this long, so overlapping runs don't fetch it twice. */
const CLAIM_MINUTES = 15
/** People's gift price can't hold more than this (its zod limit). */
const GIFT_PRICE_MAX = 2_000_000_000

export const watchHref = (id: string) => `/app/prices/${id}`

type Stats = { lowest: (Price & { at: string }) | null; first: (Price & { at: string }) | null }

/** The lowest price (in each watch's current currency) and the first price of each watch. */
async function statsOf(tx: Tx, rows: WatchRow[]): Promise<Map<string, Stats>> {
  const map = new Map<string, Stats>()
  if (!rows.length) return map
  const ids = rows.map((r) => r.id)
  const [lows, firsts] = await Promise.all([
    tx
      .selectDistinctOn([p.watchId, p.currency], { watchId: p.watchId, currency: p.currency, minor: p.priceMinor, at: p.observedAt })
      .from(p)
      .where(inArray(p.watchId, ids))
      .orderBy(p.watchId, p.currency, asc(p.priceMinor), asc(p.observedAt)),
    tx
      .selectDistinctOn([p.watchId], { watchId: p.watchId, currency: p.currency, minor: p.priceMinor, at: p.observedAt })
      .from(p)
      .where(inArray(p.watchId, ids))
      .orderBy(p.watchId, asc(p.observedAt)),
  ])
  for (const row of rows) {
    const low = lows.find((l) => l.watchId === row.id && l.currency === row.currency)
    const first = firsts.find((f) => f.watchId === row.id)
    map.set(row.id, {
      lowest: low ? { minor: low.minor, currency: low.currency, at: low.at.toISOString() } : null,
      first: first ? { minor: first.minor, currency: first.currency, at: first.at.toISOString() } : null,
    })
  }
  return map
}

export function toWatch(row: WatchRow, stats: Stats | undefined): PriceWatch {
  const price = row.priceMinor !== null && row.currency ? { minor: row.priceMinor, currency: row.currency } : null
  const lowest = stats?.lowest ?? null
  const first = stats?.first ?? null
  return {
    id: row.id,
    url: row.url,
    title: row.title || hostOf(row.url),
    imageUrl: row.imageUrl,
    shop: row.shop || shopName(row.url),
    price,
    priceLabel: price ? formatPrice(price.minor, price.currency) : null,
    availability: row.availability,
    status: row.status,
    reason: row.reason,
    reasonLabel: row.reason ? reasonLabels[row.reason] : null,
    alertMode: row.alertMode,
    targetMinor: row.targetMinor,
    targetLabel: row.targetMinor !== null && row.currency ? formatPrice(row.targetMinor, row.currency) : null,
    active: row.active,
    giftId: row.giftId,
    lowest,
    lowestLabel: lowest ? formatPrice(lowest.minor, lowest.currency) : null,
    first,
    changePercent: price && first && first.currency === price.currency ? percentChange(first.minor, price.minor) : null,
    checkedAt: row.checkedAt?.toISOString() ?? null,
    nextCheckAt: row.nextCheckAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
  }
}

async function findRow(tx: Tx, id: string) {
  const [row] = await tx.select().from(w).where(eq(w.id, id))
  return row ?? null
}

async function requireRow(tx: Tx, id: string) {
  const row = await findRow(tx, id)
  if (!row) throw new PricesInputError("That watch isn't there anymore.")
  return row
}

async function detail(tx: Tx, id: string): Promise<WatchDetail | null> {
  const row = await findRow(tx, id)
  if (!row) return null
  const [stats, points] = await Promise.all([
    statsOf(tx, [row]),
    tx
      .select({ id: p.id, at: p.observedAt, minor: p.priceMinor, currency: p.currency, availability: p.availability })
      .from(p)
      .where(and(eq(p.watchId, id), sql`${p.observedAt} > now() - make_interval(days => ${HISTORY_DAYS})`))
      .orderBy(asc(p.observedAt))
      .limit(2000),
  ])
  return {
    ...toWatch(row, stats.get(id)),
    points: points.map((pt): PricePoint => ({ id: pt.id, at: pt.at.toISOString(), minor: pt.minor, currency: pt.currency, availability: pt.availability })),
  }
}

async function requireDetail(id: string) {
  const found = await asViewer((tx) => detail(tx, id))
  if (!found) throw new PricesInputError("That watch isn't there anymore.")
  return found
}

function isUniqueViolation(error: unknown) {
  const e = error as { code?: string; cause?: { code?: string } }
  return e.code === "23505" || e.cause?.code === "23505"
}

// --- one check -------------------------------------------------------------------

function baseUrl() {
  return (process.env.BETTER_AUTH_URL ?? "").replace(/\/+$/, "")
}

/** Keeps a People gift idea's price in step with its watch. Best effort: the watch is saved either way. */
async function syncGiftPrice(giftId: string, price: Price) {
  if (price.minor > GIFT_PRICE_MAX || !(await hasModule("people"))) return
  try {
    await runModuleAction("people", "updateGift", { id: giftId, price })
  } catch (error) {
    console.warn("prices: couldn't update the gift idea's price", error)
  }
}

/**
 * Applies one page check to a watch: status, price, title and picture, the
 * history point, an alert when the change deserves one, and the next check.
 * The fetch happens before, outside any transaction.
 */
async function applyCheck(id: string, check: PageCheck, now: Date) {
  const synced = await asViewer(async (tx) => {
    const row = await findRow(tx, id)
    if (!row) return null
    const failures = check.outcome.kind === "error" ? row.failures + 1 : 0
    const status = statusAfter(check.outcome, failures)
    const set: Partial<typeof w.$inferInsert> = {
      checkedAt: now,
      nextCheckAt: nextCheckAt(now, check.outcome, failures),
      failures,
      ...(status ?? {}),
    }
    const product = check.product
    if (product) {
      // The page's name once; after that the owner's (they may have renamed it).
      if (product.title && !row.title) set.title = product.title
      if (product.imageUrl) set.imageUrl = product.imageUrl
      set.shop = shopName(row.url, product.siteName).slice(0, 80)
    }
    let changed: Price | null = null
    if (check.outcome.kind === "ok" && product?.priceMinor != null && product.currency) {
      const current: Observation = { priceMinor: product.priceMinor, currency: product.currency, availability: product.availability }
      const [last] = await tx
        .select({ priceMinor: p.priceMinor, currency: p.currency, availability: p.availability, at: p.observedAt })
        .from(p)
        .where(eq(p.watchId, id))
        .orderBy(desc(p.observedAt))
        .limit(1)
      set.priceMinor = product.priceMinor
      set.currency = product.currency
      set.availability = product.availability
      if (needsPoint(last ?? null, current, now)) {
        const [point] = await tx
          .insert(p)
          .values({ watchId: id, observedAt: now, priceMinor: product.priceMinor, currency: product.currency, availability: product.availability })
          .returning({ id: p.id })
        const reason = alertFor({ mode: row.alertMode, targetMinor: row.targetMinor }, last ?? null, current)
        // A new price replaces an alert not sent yet: the card would be stale.
        set.alertPointId = reason ? point!.id : null
        set.alertReason = reason
      }
      if (row.priceMinor !== product.priceMinor || row.currency !== product.currency) changed = { minor: product.priceMinor, currency: product.currency }
      await tx.delete(p).where(and(eq(p.watchId, id), sql`${p.observedAt} < now() - make_interval(days => ${HISTORY_DAYS})`))
    }
    await tx.update(w).set(set).where(eq(w.id, id))
    return changed && row.giftId ? { giftId: row.giftId, price: changed } : null
  })
  if (synced) await syncGiftPrice(synced.giftId, synced.price)
}

/** Fetches and applies one watch now. */
async function runCheck(row: Pick<WatchRow, "id" | "url">, now = new Date()) {
  const check = await checkPage(row.url, { site: baseUrl() })
  if (check.outcome.kind !== "ok") console.info("prices: check", { host: hostOf(row.url), outcome: check.outcome.kind, detail: check.detail })
  await applyCheck(row.id, check, now)
}

/**
 * The background run (osbot calls it every few minutes): the watches whose
 * time has come, oldest first, at most CHECKS_PER_RUN and one per shop, each
 * claimed first so a parallel run skips it.
 */
export async function checkDue(now = new Date()): Promise<{ checked: number; due: number }> {
  const due = await asViewer((tx) =>
    tx
      .select({ id: w.id, url: w.url })
      .from(w)
      .where(and(eq(w.active, true), lte(w.nextCheckAt, now)))
      .orderBy(asc(w.nextCheckAt))
      .limit(50),
  )
  const hosts = new Set<string>()
  const picked = due.filter((row) => {
    const host = hostOf(row.url)
    if (hosts.has(host) || hosts.size >= CHECKS_PER_RUN) return false
    hosts.add(host)
    return true
  })
  if (!picked.length) return { checked: 0, due: due.length }
  const claimed = await asViewer((tx) =>
    tx
      .update(w)
      .set({ nextCheckAt: new Date(now.getTime() + CLAIM_MINUTES * 60_000) })
      .where(and(inArray(w.id, picked.map((r) => r.id)), lte(w.nextCheckAt, now)))
      .returning({ id: w.id }),
  )
  const mine = new Set(claimed.map((c) => c.id))
  const started = Date.now()
  let checked = 0
  for (const row of picked) {
    if (!mine.has(row.id)) continue
    if (Date.now() - started > RUN_BUDGET_MS) break // the rest stays claimed and comes back after CLAIM_MINUTES
    await runCheck(row)
    checked++
  }
  return { checked, due: due.length }
}

// --- adding ----------------------------------------------------------------------

/**
 * A stopped watch, without the alert it hadn't sent yet: Resume, maybe days
 * later, must not deliver that old price as news.
 */
const STOPPED = { active: false, alertPointId: null, alertReason: null } satisfies Partial<typeof w.$inferInsert>

async function activeCount(tx: Tx) {
  const [row] = await tx.select({ n: count() }).from(w).where(eq(w.active, true))
  return Number(row?.n ?? 0)
}

/**
 * Watches a page (or finds the watch it already has, and resumes it), then
 * checks it right away so the owner sees the price. Shared by the app, osbot
 * ("🏷 Watch price", /watch) and People's gift ideas.
 */
export async function addWatch(input: z.infer<typeof createWatchInput> & { giftId?: string | null; title?: string }): Promise<AddResult> {
  const url = canonicalUrl(input.url)
  const syntax = checkUrl(url)
  if (!syntax.ok) throw new PricesInputError("That link can't be watched: use the shop's public product page.")
  if (input.alertMode === "target" && input.targetMinor === null) throw new PricesInputError("Set the target price, or alert on any drop.")
  const { id, duplicate, fresh } = await asViewer(async (tx) => {
    // A gift idea whose link changed: its watch of the old link lets go of it
    // (kept, stopped), or the new link could never be watched (one watch per idea).
    if (input.giftId) await tx.update(w).set({ giftId: null, ...STOPPED }).where(and(eq(w.giftId, input.giftId), ne(w.url, url)))
    const [existing] = await tx.select().from(w).where(eq(w.url, url))
    if (existing) {
      if (input.giftId && existing.giftId && existing.giftId !== input.giftId) {
        throw new PricesInputError("That page is already watched for another gift idea.")
      }
      if (!existing.active && (await activeCount(tx)) >= MAX_WATCHES) throw new PricesInputError(`You're watching ${MAX_WATCHES} pages, the most there can be. Stop one first.`)
      const set: Partial<typeof w.$inferInsert> = { active: true }
      if (input.giftId && !existing.giftId) set.giftId = input.giftId
      await tx.update(w).set(set).where(eq(w.id, existing.id))
      const recent = existing.checkedAt && Date.now() - existing.checkedAt.getTime() < FRESH_MINUTES * 60_000
      return { id: existing.id, duplicate: true, fresh: Boolean(recent) }
    }
    if ((await activeCount(tx)) >= MAX_WATCHES) throw new PricesInputError(`You're watching ${MAX_WATCHES} pages, the most there can be. Stop one first.`)
    try {
      const [row] = await tx
        .insert(w)
        .values({
          url,
          title: (input.title ?? "").slice(0, 200),
          shop: shopName(url),
          alertMode: input.alertMode,
          targetMinor: input.targetMinor,
          giftId: input.giftId ?? null,
        })
        .returning({ id: w.id })
      return { id: row!.id, duplicate: false, fresh: false }
    } catch (error) {
      if (isUniqueViolation(error)) throw new PricesInputError("That gift idea already has a watch.")
      throw error
    }
  })
  if (!fresh) await runCheck({ id, url })
  return { watch: await requireDetail(id), duplicate }
}

// --- the actions -------------------------------------------------------------------

async function stopOrResume(id: string, active: boolean): Promise<WatchDetail> {
  await asViewer(async (tx) => {
    const row = await requireRow(tx, id)
    if (active && !row.active && (await activeCount(tx)) >= MAX_WATCHES) {
      throw new PricesInputError(`You're watching ${MAX_WATCHES} pages, the most there can be. Stop one first.`)
    }
    await tx
      .update(w)
      .set(active ? { active, nextCheckAt: row.nextCheckAt < new Date() ? new Date() : row.nextCheckAt } : STOPPED)
      .where(eq(w.id, id))
  })
  return requireDetail(id)
}

export async function stopWatch(id: string) {
  return stopOrResume(id, false)
}

export async function resumeWatch(id: string) {
  return stopOrResume(id, true)
}

export const actions = {
  list: defineAction({
    description:
      "The user's price watches (product pages whose price is checked a few times a day), newest first: product title, shop, current price, availability, lowest price ever, % change since watching started, alert mode (any drop, below a target price, back in stock), whether it's active, and whether the price is unavailable (the shop blocks bots or the page has no structured price). Optionally filtered by text in the title, shop or link.",
    kind: "read",
    input: listWatchesInput,
    handler: async ({ query, includeStopped, limit }): Promise<WatchesList> =>
      asViewer(async (tx) => {
        const where: SQL[] = []
        if (query) where.push(or(foldedLike(w.title, likeContains(query)), foldedLike(w.shop, likeContains(query)), foldedLike(w.url, likeContains(query)))!)
        if (!includeStopped) where.push(eq(w.active, true))
        const rows = await tx
          .select()
          .from(w)
          .where(where.length ? and(...where) : undefined)
          .orderBy(desc(w.active), desc(w.createdAt))
          .limit(limit)
        const stats = await statsOf(tx, rows)
        return { watches: rows.map((r) => toWatch(r, stats.get(r.id))), max: MAX_WATCHES }
      }),
  }),
  get: defineAction({
    description: "One price watch with its price history (oldest first, the last two years), lowest price and % change. Null if it doesn't exist.",
    kind: "read",
    input: watchIdInput,
    handler: async ({ id }): Promise<WatchDetail | null> => asViewer((tx) => detail(tx, id)),
  }),
  create: defineAction({
    description:
      "Watch a product page's price: the link, and when to alert in Telegram: alertMode 'drop' (any drop, or back in stock; default), 'target' (at or below targetMinor, in the product's currency, minor units) or 'stock' (back in stock only). The page is checked right away and then every 6–12 hours, politely (robots.txt, structured data only). Watching a page already watched returns that watch (duplicate) and resumes it.",
    kind: "write",
    input: createWatchInput,
    handler: (input): Promise<AddResult> => addWatch(input),
  }),
  update: defineAction({
    description: "Change a price watch: its alert mode ('drop', 'target', 'stock'), the target price (minor units in the product's currency; null clears it) or its name.",
    kind: "write",
    input: updateWatchInput,
    handler: async ({ id, alertMode, targetMinor, title }): Promise<WatchDetail> => {
      await asViewer(async (tx) => {
        const row = await requireRow(tx, id)
        const mode = alertMode ?? row.alertMode
        const target = targetMinor !== undefined ? targetMinor : row.targetMinor
        if (mode === "target" && target === null) throw new PricesInputError("Set the target price, or alert on any drop.")
        const set: Partial<typeof w.$inferInsert> = {}
        if (alertMode !== undefined) set.alertMode = alertMode
        if (targetMinor !== undefined) set.targetMinor = targetMinor
        if (title !== undefined) set.title = title
        if (Object.keys(set).length) await tx.update(w).set(set).where(eq(w.id, id))
      })
      return requireDetail(id)
    },
  }),
  check: defineAction({
    description: `Check a price watch's page now (a check younger than ${FRESH_MINUTES} minutes is reused instead, to be gentle with the shop). Returns the watch as it is after the check.`,
    kind: "write",
    input: watchIdInput,
    handler: async ({ id }): Promise<WatchDetail> => {
      const row = await asViewer((tx) => requireRow(tx, id))
      const recent = row.checkedAt && Date.now() - row.checkedAt.getTime() < FRESH_MINUTES * 60_000
      if (!recent) await runCheck(row)
      return requireDetail(id)
    },
  }),
  stop: defineAction({
    description: "Stop watching a price (kept with its history; resume brings it back).",
    kind: "write",
    input: watchIdInput,
    handler: ({ id }) => stopWatch(id),
  }),
  resume: defineAction({
    description: "Resume a stopped price watch.",
    kind: "write",
    input: watchIdInput,
    handler: ({ id }) => resumeWatch(id),
  }),
  delete: defineAction({
    description: "Permanently delete a price watch and its history. A gift idea it priced keeps its last price.",
    kind: "write",
    input: watchIdInput,
    handler: async ({ id }) =>
      asViewer(async (tx) => {
        const deleted = await tx.delete(w).where(eq(w.id, id)).returning({ id: w.id })
        return { deleted: deleted.length }
      }),
  }),
  giftWatches: defineAction({
    description: "The price watches of People gift ideas, by gift idea id: whether it's watched, the current and lowest price, or why the price is unavailable.",
    kind: "read",
    input: giftWatchesInput,
    handler: async ({ giftIds }): Promise<GiftWatch[]> => {
      if (!giftIds.length) return []
      return asViewer(async (tx) => {
        const rows = await tx.select().from(w).where(inArray(w.giftId, giftIds))
        const stats = await statsOf(tx, rows)
        return rows.map((row) => {
          const watch = toWatch(row, stats.get(row.id))
          return {
            giftId: row.giftId!,
            watchId: row.id,
            active: row.active,
            status: row.status,
            priceLabel: watch.priceLabel,
            lowestLabel: watch.lowestLabel,
            reasonLabel: watch.reasonLabel,
            checkedAt: watch.checkedAt,
            href: watchHref(row.id),
          }
        })
      })
    },
  }),
  watchGift: defineAction({
    description: "Watch the price of a People gift idea's link (its price then follows the watch). Resumes an existing watch of the same link.",
    kind: "write",
    input: watchGiftInput,
    handler: ({ giftId, url }): Promise<AddResult> => addWatch({ url, alertMode: "drop", targetMinor: null, giftId }),
  }),
  unwatchGift: defineAction({
    description: "Stop watching the price of a People gift idea (the watch is kept, stopped).",
    kind: "write",
    input: unwatchGiftInput,
    handler: async ({ giftId }): Promise<{ stopped: number }> =>
      asViewer(async (tx) => {
        const rows = await tx.update(w).set(STOPPED).where(eq(w.giftId, giftId)).returning({ id: w.id })
        return { stopped: rows.length }
      }),
  }),
}
