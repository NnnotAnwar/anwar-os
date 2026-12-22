/*
 * anwar.os service worker. Hand-written and small on purpose.
 *
 * Pages
 * - Network first, always. The key app pages (OFFLINE_PAGES: Today, Inbox,
 *   Tasks, Notes, a new note, Budget, Capture) are also saved when they load,
 *   so offline they open from that copy; the page shows "Offline · showing
 *   saved copy from 14:02" (src/components/offline/offline-banner.tsx asks
 *   this worker how it was served). Every other page offline gets
 *   /offline.html.
 * - The saved copy is the whole response, CSP header included, so its nonce
 *   still matches its scripts. It is the signed-in user's own data on their
 *   own device; it is deleted on sign-out (the app clears it, and so does this
 *   worker when one of those pages redirects to /login), and only ever served
 *   when the network fails or takes longer than NETWORK_TIMEOUT_MS.
 * - Only plain addresses are saved (no ?query), only 200 HTML, never a redirect.
 *
 * Never touched (the browser handles them as if there were no worker):
 * /api/* (auth, the sync API, everything else), anything that isn't GET,
 * other origins, and React Server Component requests (RSC header,
 * Next-Router-* headers, ?_rsc=). A client-side navigation that can't reach
 * the server falls back to a full page load, which lands in the page handler.
 *
 * Assets: /_next/static/ (content-hashed, immutable) and /icons/ are cache
 * first, but only plain public 200s: nothing private or no-store, nothing
 * redirected, nothing that set a cookie. Warming a page also saves the
 * assets its HTML names (saveAssets), so it works offline without having
 * been opened.
 *
 * Background Sync (Chromium; iOS has none, the app syncs when it opens):
 * replays the offline outbox (src/lib/offline) with the same contract as
 * src/lib/offline/sync.ts. The database and lock names are shared with
 * src/lib/offline/outbox.ts and client.ts; outbox.test.ts checks them.
 *
 * Versioning: every cache name carries a version; on activate, any anwar-os-*
 * cache that isn't current is deleted. Bump VERSION when the offline page or
 * the precache list changes, PAGES_VERSION when saved pages must be dropped
 * (e.g. their markup can't run with new assets), STATIC_VERSION likewise.
 */
const VERSION = "3"
const PAGES_VERSION = "1"
const STATIC_VERSION = "1"
const SHELL_CACHE = `anwar-os-shell-v${VERSION}`
const PAGES_CACHE = `anwar-os-pages-v${PAGES_VERSION}`
const STATIC_CACHE = `anwar-os-static-v${STATIC_VERSION}`
const CURRENT_CACHES = [SHELL_CACHE, PAGES_CACHE, STATIC_CACHE]
const OFFLINE_URL = "/offline.html"
const PRECACHE = [OFFLINE_URL, "/icons/icon-192.png"]
const MAX_STATIC_ENTRIES = 300
const OFFLINE_PAGES = ["/app", "/app/inbox", "/app/tasks", "/app/notes", "/app/notes/new", "/app/budget", "/app/capture"]
/** A saved page is shown when the network hasn't answered by then (iOS "connected" with no internet). */
const NETWORK_TIMEOUT_MS = 6000
const SAVED_AT_HEADER = "x-anwar-saved-at"

const OUTBOX_DB = "anwar-os-offline"
const OUTBOX_DB_VERSION = 1
const OUTBOX_STORE = "outbox"
const SYNC_LOCK = "anwar-os-outbox-sync"
const BACKGROUND_SYNC_TAG = "anwar-os-outbox"

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith("anwar-os-") && !CURRENT_CACHES.includes(key)) await caches.delete(key)
      }
      if (self.registration.navigationPreload) await self.registration.navigationPreload.enable()
      await self.clients.claim()
    })(),
  )
})

function isRscRequest(request, url) {
  const h = request.headers
  return (
    h.get("RSC") === "1" ||
    h.has("Next-Router-State-Tree") ||
    h.has("Next-Router-Prefetch") ||
    h.has("Next-Router-Segment-Prefetch") ||
    url.searchParams.has("_rsc")
  )
}

self.addEventListener("fetch", (event) => {
  const { request } = event
  if (request.method !== "GET") return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (url.pathname.startsWith("/api/") || isRscRequest(request, url)) return

  if (request.mode === "navigate") {
    event.respondWith(navigation(event, url))
    return
  }
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/")) {
    event.respondWith(cacheFirst(request))
  }
})

// ---------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------

/** The cache key for a page that may be saved, or null. Trailing slashes don't count. */
function pageKey(url) {
  const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : url.pathname
  return OFFLINE_PAGES.includes(path) ? path : null
}

/** Pages served from the cache, by the client they were served to (and by key as a fallback). */
const servedFromCache = new Map()

function noteServed(event, key, savedAt) {
  const entry = { savedAt, at: Date.now() }
  if (event.resultingClientId) servedFromCache.set(event.resultingClientId, entry)
  servedFromCache.set(key, entry)
}

function timeout(ms) {
  return new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), ms))
}

async function navigation(event, url) {
  const key = url.search ? null : pageKey(url)
  const lookupKey = pageKey(url)

  const fromNetwork = (async () => {
    const generation = pagesGeneration
    const response = (await event.preloadResponse) || (await fetch(event.request))
    event.waitUntil(remember(response, key ?? lookupKey, Boolean(key), generation))
    return response
  })()
  // Keep going after a timeout, so a slow load still refreshes the saved copy.
  event.waitUntil(fromNetwork.then(() => undefined, () => undefined))

  const saved = lookupKey ? await savedPage(lookupKey) : undefined
  try {
    return saved ? await Promise.race([fromNetwork, timeout(NETWORK_TIMEOUT_MS)]) : await fromNetwork
  } catch {
    if (saved) {
      noteServed(event, lookupKey, saved.headers.get(SAVED_AT_HEADER))
      return saved
    }
    return (await caches.match(OFFLINE_URL)) || Response.error()
  }
}

/**
 * Bumped whenever the saved pages are dropped (sign-out). A page fetched
 * before that, still signed in, must not be saved after it: remember() skips
 * a response whose fetch started in an older generation.
 */
let pagesGeneration = 0

async function forgetPages() {
  pagesGeneration++
  await caches.delete(PAGES_CACHE)
}

async function savedPage(key) {
  const cache = await caches.open(PAGES_CACHE)
  return cache.match(key)
}

/**
 * Saves a copy of a page that came from the network, when `save` and it's a
 * plain 200 HTML page. A saved page that now redirects means the session is
 * gone (src/proxy.ts sends signed-out visitors to /login): drop every copy.
 */
async function remember(response, key, save, generation) {
  if (!key) return
  const signedOut =
    response.type === "opaqueredirect" || (response.redirected && new URL(response.url).pathname === "/login")
  if (signedOut) {
    await forgetPages()
    return
  }
  if (!save || response.status !== 200 || response.type !== "basic" || response.redirected) return
  if (!(response.headers.get("content-type") || "").includes("text/html")) return
  const headers = new Headers(response.headers)
  headers.set(SAVED_AT_HEADER, new Date().toISOString())
  const copy = response.clone()
  const body = await copy.blob()
  if (generation !== pagesGeneration) return // signed out meanwhile
  const cache = await caches.open(PAGES_CACHE)
  await cache.put(key, new Response(body, { status: 200, statusText: copy.statusText, headers }))
}

/** Saves the offline pages that aren't saved yet (a page's first visit offline would otherwise fail). */
async function warm() {
  const cache = await caches.open(PAGES_CACHE)
  for (const key of OFFLINE_PAGES) {
    if (await cache.match(key)) continue
    const generation = pagesGeneration
    try {
      const response = await fetch(key, { credentials: "same-origin", redirect: "manual", headers: { Accept: "text/html" } })
      const page = response.status === 200 ? response.clone() : null
      await remember(response, key, true, generation)
      // Signed out meanwhile: the rest would be fetched without a session.
      if (generation !== pagesGeneration) return
      // Signed out: stop here; remember() dropped the cache.
      if (response.type === "opaqueredirect") return
      // Nothing has loaded this page's styles and scripts through the worker.
      if (page && (await cache.match(key))) await saveAssets(await page.text())
    } catch {
      return
    }
  }
}

// ---------------------------------------------------------------------------
// Assets
// ---------------------------------------------------------------------------

function isCacheable(response) {
  if (!response.ok || response.type !== "basic" || response.redirected) return false
  if (response.headers.has("set-cookie")) return false
  const cacheControl = response.headers.get("cache-control") || ""
  return !/no-store|private/i.test(cacheControl)
}

async function cacheFirst(request) {
  const cache = await caches.open(STATIC_CACHE)
  const hit = await cache.match(request)
  if (hit) return hit
  const response = await fetch(request)
  if (isCacheable(response)) {
    await cache.put(request, response.clone())
    trim(cache)
  }
  return response
}

/**
 * Puts a saved page's build assets (CSS, scripts, fonts) in the asset cache.
 * A page saved by warm() was never opened, and the first page of a fresh
 * install loaded before this worker controlled it, so their assets were only
 * in the browser's HTTP cache, which iOS may empty: offline the page would
 * show without styles or not start.
 */
async function saveAssets(html) {
  const urls = new Set(html.match(/\/_next\/static\/[\w\-./]+\.(?:js|css|woff2)\b/g) || [])
  const cache = await caches.open(STATIC_CACHE)
  for (const url of urls) {
    try {
      if (await cache.match(url)) continue
      const response = await fetch(url, { credentials: "same-origin" })
      if (isCacheable(response)) await cache.put(url, response)
    } catch {
      return // offline again: the rest can wait
    }
  }
  await trim(cache)
}

/** Old hashed chunks pile up across deploys; keep the newest entries only. */
async function trim(cache) {
  const keys = await cache.keys()
  for (const key of keys.slice(0, Math.max(0, keys.length - MAX_STATIC_ENTRIES))) await cache.delete(key)
}

// ---------------------------------------------------------------------------
// Messages from the app
// ---------------------------------------------------------------------------

self.addEventListener("message", (event) => {
  const data = event.data || {}
  const reply = (message) => {
    if (event.ports && event.ports[0]) event.ports[0].postMessage(message)
  }
  switch (data.type) {
    case "page-info": {
      // How was this client's page served? { fromCache, savedAt }.
      const byClient = event.source && servedFromCache.get(event.source.id)
      const byKey = data.path && servedFromCache.get(data.path)
      const entry = byClient || (byKey && Date.now() - byKey.at < 30_000 ? byKey : null)
      reply({ fromCache: Boolean(entry), savedAt: entry ? entry.savedAt : null })
      break
    }
    case "warm-pages":
      event.waitUntil(warm().then(() => reply({ ok: true }), () => reply({ ok: false })))
      break
    case "forget-pages":
      event.waitUntil(forgetPages().then(() => reply({ ok: true })))
      break
  }
})

// ---------------------------------------------------------------------------
// Background Sync: replay the outbox while the app is closed
// ---------------------------------------------------------------------------

self.addEventListener("sync", (event) => {
  if (event.tag === BACKGROUND_SYNC_TAG) event.waitUntil(replayOutbox())
})

function idb(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function openOutbox() {
  const request = indexedDB.open(OUTBOX_DB, OUTBOX_DB_VERSION)
  request.onupgradeneeded = () => {
    const db = request.result
    if (!db.objectStoreNames.contains(OUTBOX_STORE)) db.createObjectStore(OUTBOX_STORE, { keyPath: "id" }).createIndex("seq", "seq")
  }
  return idb(request)
}

function storeOp(db, mode, op) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(OUTBOX_STORE, mode)
    const request = op(tx.objectStore(OUTBOX_STORE))
    let result
    request.onsuccess = () => {
      result = request.result
    }
    tx.oncomplete = () => resolve(result)
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}

/**
 * Reads the item and writes `change(item)` back in one transaction, so an
 * amend or a discard can't slip in between: "delete" deletes it, an object
 * replaces it, anything else leaves it. Nothing happens when the item is
 * gone. Resolves to what `change` returned (null when the item was gone).
 */
function updateItem(db, id, change) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(OUTBOX_STORE, "readwrite")
    const store = tx.objectStore(OUTBOX_STORE)
    const read = store.get(id)
    let result = null
    read.onsuccess = () => {
      if (!read.result) return
      result = change(read.result)
      if (result === "delete") store.delete(id)
      else if (result && typeof result === "object") store.put(result)
    }
    tx.oncomplete = () => resolve(result)
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}

/** Same as removeSent() in src/lib/offline/outbox.ts: false when it changed while on its way. */
async function removeSent(db, sent) {
  const result = await updateItem(db, sent.id, (item) =>
    JSON.stringify(item.payload) === JSON.stringify(sent.payload) ? "delete" : "changed",
  )
  return result !== "changed"
}

/** Same as markFailed() in src/lib/offline/outbox.ts: on the item as it is now, never bringing back a discarded one. */
function markFailed(db, id, error) {
  const at = new Date().toISOString()
  return updateItem(db, id, (item) => ({ ...item, status: "failed", error, attempts: item.attempts + 1, lastAttemptAt: at }))
}

async function tellClients() {
  for (const client of await self.clients.matchAll({ type: "window" })) client.postMessage({ type: "outbox:changed" })
}

/** Same rules as syncOutbox() in src/lib/offline/sync.ts. Throws to make the browser try again later. */
async function replayOutbox() {
  const run = async () => {
    const db = await openOutbox()
    try {
      const items = (await storeOp(db, "readonly", (s) => s.index("seq").getAll())).filter((i) => i.status === "pending")
      for (let index = 0; index < items.length; index++) {
        // Discarded or typed into since the list was read: send it as it is now, or not at all.
        const item = await storeOp(db, "readonly", (s) => s.get(items[index].id))
        if (!item || item.status !== "pending") continue
        let response
        try {
          response = await fetch(`/api/sync/${item.kind}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: item.id, userId: item.userId, capturedAt: item.capturedAt, payload: item.payload }),
            credentials: "same-origin",
            cache: "no-store",
          })
        } catch {
          throw new Error("offline")
        }
        let body = null
        try {
          body = await response.json()
        } catch {
          // not JSON
        }
        if (response.ok && body && body.ok === true) {
          // Changed while on its way (a note typed into): the server has an older version, so send it again.
          if (!(await removeSent(db, item))) index--
          continue
        }
        if (response.status === 401) break
        if (response.status === 409 && body && body.error === "other_user") continue
        if (response.status === 408 || response.status === 429 || response.status >= 500 || response.ok) {
          throw new Error(`server ${response.status}`)
        }
        const message = (body && typeof body.message === "string" && body.message) || "The server didn't accept this. Edit it in the app or discard it."
        await markFailed(db, item.id, message)
      }
    } finally {
      db.close()
      await tellClients()
    }
  }
  if (self.navigator && self.navigator.locks) return self.navigator.locks.request(SYNC_LOCK, run)
  return run()
}
