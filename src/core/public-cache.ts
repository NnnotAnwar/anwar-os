import "server-only"
import { revalidateTag } from "next/cache"
import type { ActionDef } from "@/core/module"
import { bumpPublishedSlugs } from "@/lib/published-slugs"
import { queueIndexNowSync } from "@/modules/ops/lib/indexnow-queue"

// The public site (projects, notes, CV, ideas, /now) is cached for days and
// dropped by tag when the owner changes something. The editors' Server
// Actions call updateTag themselves, but the same actions also run from MCP,
// the REST API, the Telegram bots and the assistant, none of which went
// through them: an edit made there stayed invisible on the public pages until
// the cache expired. So the module's write actions drop the tags themselves.
//
// The same moment queues an IndexNow sync (src/modules/ops/lib/indexnow-queue.ts):
// a few minutes later, Bing, Seznam & co. hear about the sitemap URLs that
// changed. Fire-and-forget, production only, never in the write's way.
//
// It also tells the proxy its published-slug sets are stale, so a page that was
// just unpublished or deleted answers 404 on the next request
// (src/lib/published-slugs.ts).

/**
 * Marks `tags` stale with no stale window: the next visit renders fresh data.
 * Outside a request (tests, scripts) there's no cache to drop; that's not an error.
 */
export function dropPublicCache(tags: readonly string[]) {
  bumpPublishedSlugs()
  for (const tag of tags) {
    try {
      revalidateTag(tag, { expire: 0 })
    } catch {
      // No request scope: nothing of the public site's cache lives here.
    }
  }
}

/** Per write action: whether this result touched what the public site shows. Missing: always. */
export type DropWhen<T extends Record<string, ActionDef>> = {
  [K in keyof T]?: (result: Awaited<ReturnType<T[K]["handler"]>>) => boolean
}

/**
 * Wraps a module's actions so every successful write action drops `tags`
 * (a failed one changed nothing) and queues an IndexNow sync. Reads are left
 * as they are.
 *
 * `when` narrows that for writes that often leave the public site alone, such
 * as autosaving a private note. Dropping a tag inside a Server Action makes
 * Next re-render the page the editor is on after every save, so a write that
 * can't have changed anything public shouldn't.
 */
export function droppingPublicCache<T extends Record<string, ActionDef>>(
  tags: readonly string[],
  actions: T,
  when: DropWhen<T> = {},
): T {
  const wrapped: Record<string, ActionDef> = {}
  for (const [name, action] of Object.entries(actions)) {
    const touchedPublic = when[name] as ((result: unknown) => boolean) | undefined
    wrapped[name] =
      action.kind === "write"
        ? {
            ...action,
            handler: async (input) => {
              const result = await action.handler(input)
              if (!touchedPublic || touchedPublic(result)) {
                dropPublicCache(tags)
                queueIndexNowSync()
              }
              return result
            },
          }
        : action
  }
  return wrapped as T
}
