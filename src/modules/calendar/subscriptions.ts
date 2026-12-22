import "server-only"
import { and, asc, eq, isNull, lt, notInArray, or, sql } from "drizzle-orm"
import { z } from "zod"
import { actAs, asViewer, requireViewer } from "@/core/auth"
import { calendarEvents as e, calendarSubscriptions as s, calendarCategories } from "@/db/schema"
import { parseIcs, type ParsedEvent } from "./lib/ics-parse"
import { fetchFeed, SubscriptionError } from "./feed-fetch"
import { maskFeedUrl, normalizeFeedUrl } from "./lib/net"

export { SubscriptionError }

// Calendar subscriptions: ICS feeds the server reads and copies into the
// calendar (Shiftella's shifts become Work events, so the bots know a work
// day without anyone typing it). A feed is fetched over https from public
// addresses only (lib/net.ts, checked on the address each connection really
// uses), at most MAX_BYTES, within TIMEOUT_MS, with its ETag so an unchanged
// feed costs a 304. Its events are upserted by UID and the ones gone from
// the feed are deleted; edits happen in the source, so they're read-only here.
// Feeds refresh when the calendar is read and they're older than STALE_MS
// (the bots read it every minute, which makes that a schedule), or on "Sync now".

export const STALE_MS = 15 * 60_000
/** Past events older than this aren't copied (the feed's history isn't the point). */
const KEEP_PAST_DAYS = 90
/** Events kept per feed (after the old ones are dropped, so a long history doesn't crowd out what's coming). */
const MAX_EVENTS = 5000

// --- syncing ------------------------------------------------------------------------

type SubscriptionRow = typeof s.$inferSelect

function rowsFor(sub: SubscriptionRow, events: ParsedEvent[], now: Date) {
  const cutoff = now.getTime() - KEEP_PAST_DAYS * 86_400_000
  const kept = events.filter((ev) => ev.rrule || ev.end.getTime() >= cutoff)
  // Too many: the series and the soonest ones stay (a feed lists its years in any order).
  if (kept.length > MAX_EVENTS) kept.sort((a, b) => Number(!a.rrule) - Number(!b.rrule) || a.start.getTime() - b.start.getTime())
  return kept
    .slice(0, MAX_EVENTS)
    .map((ev) => ({
      subscriptionId: sub.id,
      externalUid: ev.uid,
      title: ev.title,
      notes: ev.notes,
      location: ev.location,
      category: sub.category,
      startAt: ev.start,
      endAt: ev.end,
      allDay: ev.allDay,
      timezone: ev.timezone,
      rrule: ev.rrule,
    }))
}

/** Fetches one subscription and brings its events in line. Records the outcome on the row; returns it. */
export async function syncSubscription(sub: SubscriptionRow, timezone: string, now = new Date()): Promise<{ ok: boolean; count: number; error: string | null }> {
  try {
    const fetched = await fetchFeed(sub.url, sub.etag)
    if (fetched.status === 304) {
      await asViewer((tx) => tx.update(s).set({ lastSyncedAt: now, lastError: null }).where(eq(s.id, sub.id)))
      return { ok: true, count: sub.eventCount, error: null }
    }
    const { events, windowed } = parseIcs(fetched.text, timezone, Number.POSITIVE_INFINITY, now)
    const rows = rowsFor(sub, events, now)
    // One UID once (a feed repeating a UID would fail the upsert).
    const unique = [...new Map(rows.map((r) => [r.externalUid, r])).values()]
    await asViewer(async (tx) => {
      for (let i = 0; i < unique.length; i += 500) {
        const batch = unique.slice(i, i + 500)
        await tx
          .insert(e)
          .values(batch)
          .onConflictDoUpdate({
            target: [e.subscriptionId, e.externalUid],
            set: {
              title: sql`excluded.title`,
              notes: sql`excluded.notes`,
              location: sql`excluded.location`,
              category: sql`excluded.category`,
              startAt: sql`excluded.start_at`,
              endAt: sql`excluded.end_at`,
              allDay: sql`excluded.all_day`,
              timezone: sql`excluded.timezone`,
              rrule: sql`excluded.rrule`,
            },
          })
      }
      const uids = unique.map((r) => r.externalUid)
      await tx
        .delete(e)
        .where(and(eq(e.subscriptionId, sub.id), uids.length ? notInArray(e.externalUid, uids) : undefined))
      // A series with exceptions is written out for a window around now: keep no ETag, so a
      // feed that doesn't change is still read again and the window moves along.
      await tx.update(s).set({ etag: windowed ? null : fetched.etag, lastSyncedAt: now, lastError: null, eventCount: unique.length }).where(eq(s.id, sub.id))
    })
    return { ok: true, count: unique.length, error: null }
  } catch (error) {
    const message = error instanceof SubscriptionError ? error.message : "The calendar couldn't be imported. It'll be tried again later."
    if (!(error instanceof SubscriptionError)) console.error("calendar subscription sync failed", error)
    // Recorded as synced too, so a broken feed is retried after STALE_MS, not on every read.
    await asViewer((tx) => tx.update(s).set({ lastSyncedAt: now, lastError: message.slice(0, 500) }).where(eq(s.id, sub.id)))
    return { ok: false, count: sub.eventCount, error: message }
  }
}

const syncing = new Set<string>()

/** Refreshes the viewer's enabled subscriptions not synced within STALE_MS (one at a time, each once at a time). */
export async function syncStale(timezone: string, now = new Date()) {
  const stale = await asViewer((tx) =>
    tx
      .select()
      .from(s)
      .where(and(eq(s.enabled, true), or(isNull(s.lastSyncedAt), lt(s.lastSyncedAt, new Date(now.getTime() - STALE_MS)))))
      .orderBy(asc(s.lastSyncedAt)),
  )
  for (const sub of stale) {
    if (syncing.has(sub.id)) continue
    syncing.add(sub.id)
    try {
      await syncSubscription(sub, timezone, now)
    } finally {
      syncing.delete(sub.id)
    }
  }
}

/** Last time each owner's subscriptions were checked for staleness: one query a minute at most. */
const checkedAt = new Map<string, number>()

/**
 * After the response (Next's `after`), refresh stale subscriptions as the
 * current viewer. Outside a request (tests, scripts) it does nothing.
 */
export async function refreshSubscriptionsLater() {
  try {
    const viewer = await requireViewer()
    const last = checkedAt.get(viewer.id) ?? 0
    if (Date.now() - last < 60_000) return
    checkedAt.set(viewer.id, Date.now())
    const { after } = await import("next/server")
    after(() => actAs(viewer, () => syncStale(viewer.timezone)).catch((error) => console.error("calendar subscriptions refresh failed", error)))
  } catch {
    // No request scope or no viewer: nothing to refresh here.
  }
}

// --- the owner's list ---------------------------------------------------------------

export type Subscription = {
  id: string
  name: string
  link: string
  category: (typeof calendarCategories)[number]
  enabled: boolean
  lastSyncedAt: string | null
  lastError: string | null
  eventCount: number
}

const toSubscription = (row: SubscriptionRow): Subscription => ({
  id: row.id,
  name: row.name,
  link: maskFeedUrl(row.url),
  category: row.category,
  enabled: row.enabled,
  lastSyncedAt: row.lastSyncedAt?.toISOString() ?? null,
  lastError: row.lastError,
  eventCount: row.eventCount,
})

export async function listSubscriptions(): Promise<Subscription[]> {
  const rows = await asViewer((tx) => tx.select().from(s).orderBy(asc(s.createdAt)))
  return rows.map(toSubscription)
}

const category = z.enum(calendarCategories)
export const subscribeInput = z.object({
  url: z.string().trim().min(1, "Paste the calendar's link.").max(2000, "That link is too long."),
  name: z.string().trim().max(80, "Keep the name under 80 characters.").optional(),
  category: category.default("work"),
})
export const updateSubscriptionInput = z.object({
  id: z.uuid(),
  name: z.string().trim().min(1, "Name the calendar.").max(80, "Keep the name under 80 characters.").optional(),
  category: category.optional(),
  enabled: z.boolean().optional(),
})
export const subscriptionIdInput = z.object({ id: z.uuid() })

/** Adds a feed: fetched and read first (a bad link is refused, not saved), then its events imported. */
export async function subscribe(input: z.infer<typeof subscribeInput>, timezone: string): Promise<Subscription> {
  const normalized = normalizeFeedUrl(input.url)
  if ("error" in normalized) throw new SubscriptionError(normalized.error)
  const fetched = await fetchFeed(normalized.url, null)
  if (fetched.status !== 200) throw new SubscriptionError("The calendar didn't send its events. Try again.")
  const parsed = parseIcs(fetched.text, timezone)
  const name = (input.name || parsed.name || new URL(normalized.url).hostname).slice(0, 80)
  const [row] = await asViewer((tx) =>
    tx.insert(s).values({ name, url: normalized.url, category: input.category }).returning(),
  )
  await syncSubscription(row!, timezone)
  const [fresh] = await asViewer((tx) => tx.select().from(s).where(eq(s.id, row!.id)))
  return toSubscription(fresh!)
}

/** Renames it, changes its events' category, or pauses it. */
export async function updateSubscription({ id, ...changes }: z.infer<typeof updateSubscriptionInput>): Promise<Subscription> {
  return asViewer(async (tx) => {
    const [row] = await tx.update(s).set(changes).where(eq(s.id, id)).returning()
    if (!row) throw new SubscriptionError("That subscription is gone.")
    if (changes.category) await tx.update(e).set({ category: changes.category }).where(eq(e.subscriptionId, id))
    return toSubscription(row)
  })
}

/** Removes it and every event it brought in. */
export async function unsubscribe({ id }: z.infer<typeof subscriptionIdInput>) {
  const deleted = await asViewer((tx) => tx.delete(s).where(eq(s.id, id)).returning({ id: s.id }))
  return { deleted: deleted.length }
}

/** "Sync now". */
export async function syncNow({ id }: z.infer<typeof subscriptionIdInput>, timezone: string): Promise<Subscription> {
  const [row] = await asViewer((tx) => tx.select().from(s).where(eq(s.id, id)))
  if (!row) throw new SubscriptionError("That subscription is gone.")
  await syncSubscription(row, timezone)
  const [fresh] = await asViewer((tx) => tx.select().from(s).where(eq(s.id, id)))
  return toSubscription(fresh!)
}
