/**
 * Which /projects/<slug> and /writing/<slug> exist, answered in the proxy so an
 * unknown or unpublished address gets a real HTTP 404.
 *
 * Why the proxy: the case study and the article render inside <Suspense> (that
 * is what keeps the static shell and lets a <Link> prefetch carry the whole
 * page for the card-to-hero morph). By the time the page calls notFound() the
 * stream has started and the status is fixed at 200; Next only adds noindex.
 * `dynamicParams = false` isn't available with cacheComponents, and publishing
 * must not need a rebuild. Next's docs point at the proxy for exactly this
 * (file-conventions/loading.md, "Status codes").
 *
 * The proxy can't use `"use cache"` or cache tags, so it keeps its own set of
 * published slugs per kind:
 *
 * - A slug in the set passes without touching the database.
 * - A slug not in the set is checked again against a fresh read before the
 *   404 (at most once a second per kind), so a just-published page is never
 *   turned away by a stale set.
 * - Every write that drops the public cache (src/core/public-cache.ts) bumps a
 *   generation counter; the next check reloads the set, so an unpublished or
 *   deleted page is a 404 on the next request. The counter lives on globalThis
 *   because the proxy is bundled apart from the app: one Node process
 *   (`next start`, the standalone server) shares it. If it ever doesn't, the
 *   TTL bounds how long an unpublished page keeps its old soft 404 (200 +
 *   noindex from the page's own notFound()).
 *
 * If the read fails, the check answers null and the proxy lets the request
 * through: the page decides, as before.
 *
 * Pure apart from that counter; unit-tested in src/lib/published-slugs.test.ts.
 * The database read is src/core/published-slugs.ts.
 */

export type PublicDetailKind = "projects" | "writing"

const DETAIL_PATH = /^\/(projects|writing)\/([^/]+)\/?$/

/** `/projects/<slug>` or `/writing/<slug>` (one segment, still URL-encoded), or null. */
export function publicDetailPath(pathname: string): { kind: PublicDetailKind; slug: string } | null {
  const match = DETAIL_PATH.exec(pathname)
  if (!match) return null
  return { kind: match[1] as PublicDetailKind, slug: match[2] }
}

/** The slug format both tables enforce (projects_projects_slug_format, notes_notes_slug_format). */
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/

export function isSlugShaped(slug: string): boolean {
  return slug.length <= 80 && SLUG.test(slug)
}

const GENERATION = Symbol.for("anwar-os.published-slugs.generation")
type WithGeneration = typeof globalThis & { [GENERATION]?: number }

/** Called whenever the public cache is dropped: the proxy's sets are stale. */
export function bumpPublishedSlugs() {
  const g = globalThis as WithGeneration
  g[GENERATION] = (g[GENERATION] ?? 0) + 1
}

function generation() {
  return (globalThis as WithGeneration)[GENERATION] ?? 0
}

/** Backstop for edits that don't go through the app's actions (or a proxy that doesn't share globals). */
export const PUBLISHED_SLUGS_TTL_MS = 60_000
/** A miss reloads the set, but not more than this often per kind (random addresses from bots). */
export const MISS_RECHECK_MS = 1_000

type Entry = { slugs: Set<string>; loadedAt: number; generation: number }

export function createPublishedSlugCheck(
  load: (kind: PublicDetailKind) => Promise<Iterable<string>>,
  now: () => number = Date.now,
) {
  const entries = new Map<PublicDetailKind, Entry>()
  const loading = new Map<PublicDetailKind, { promise: Promise<Entry>; generation: number }>()

  function reload(kind: PublicDetailKind): Promise<Entry> {
    const startedGeneration = generation()
    // Concurrent checks share one read, unless a write happened since it started.
    const pending = loading.get(kind)
    if (pending && pending.generation === startedGeneration) return pending.promise
    const startedAt = now()
    const promise = load(kind).then((slugs) => {
      const entry = { slugs: new Set(slugs), loadedAt: startedAt, generation: startedGeneration }
      const current = entries.get(kind)
      // An older read finishing late doesn't replace a newer one.
      if (!current || (startedGeneration >= current.generation && startedAt >= current.loadedAt)) entries.set(kind, entry)
      return entry
    })
    const slot = { promise, generation: startedGeneration }
    loading.set(kind, slot)
    const clear = () => {
      if (loading.get(kind) === slot) loading.delete(kind)
    }
    promise.then(clear, clear)
    return promise
  }

  /** true: published. false: no such page (404). null: couldn't tell (let the page decide). */
  return async function isPublished(kind: PublicDetailKind, slug: string): Promise<boolean | null> {
    let decoded: string
    try {
      decoded = decodeURIComponent(slug)
    } catch {
      return false
    }
    if (!isSlugShaped(decoded)) return false

    try {
      let entry = entries.get(kind)
      const age = entry ? now() - entry.loadedAt : Infinity
      const fresh = entry && entry.generation === generation() && age < PUBLISHED_SLUGS_TTL_MS
      if (!entry || !fresh) entry = await reload(kind)
      else if (!entry.slugs.has(decoded) && age >= MISS_RECHECK_MS) entry = await reload(kind)
      return entry.slugs.has(decoded)
    } catch {
      return null
    }
  }
}
