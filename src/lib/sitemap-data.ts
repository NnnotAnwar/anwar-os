import "server-only"
import { statSync } from "node:fs"
import { join } from "node:path"
import { getSiteUrl } from "@/lib/site"
import type { SitemapInput } from "@/lib/sitemap"
import { getPublicCv } from "@/modules/cv/public"
import { cvUpdatedAt } from "@/modules/cv/seo"
import { getPublishedIdeas } from "@/modules/ideas/public"
import { listPublishedLinks } from "@/modules/links/public"
import { getPublishedNotes } from "@/modules/notes/public"
import { getNowPage } from "@/modules/now/public"
import { getPublishedProjects } from "@/modules/projects/public"
import { PUBLIC_TOOLS } from "@/modules/tools/catalog"

// What the sitemap is built from (src/lib/sitemap.ts turns it into entries).
// Shared by /sitemap.xml and the IndexNow sync (src/modules/ops/indexnow.ts),
// so search engines are told about exactly the pages the sitemap lists.
// Request time only (the build has no database).

/** When this build was made (.next/BUILD_ID is written once per build); undefined in dev. */
export function deployedAt(): Date | undefined {
  try {
    return statSync(join(process.cwd(), ".next", "BUILD_ID")).mtime
  } catch {
    return undefined
  }
}

/**
 * `tolerant`: a database hiccup leaves that section out instead of failing
 * (the sitemap keeps its static part). The IndexNow sync wants the failure:
 * a section read as empty would look like every page in it was removed.
 */
export async function loadSitemapInput({ tolerant }: { tolerant: boolean }): Promise<Omit<SitemapInput, "deployedAt">> {
  const soft = <T,>(p: Promise<T>, fallback: T) => (tolerant ? p.catch(() => fallback) : p)
  const [projects, notes, ideas, links, cv, now] = await Promise.all([
    soft(getPublishedProjects(), []),
    soft(getPublishedNotes(), []),
    soft(getPublishedIdeas(), []),
    soft(listPublishedLinks(), []),
    soft(getPublicCv(), null),
    soft(getNowPage(), null),
  ])
  return {
    origin: getSiteUrl().origin,
    projects,
    notes,
    ideas,
    links: links.map((l) => ({ updatedAt: l.updated_at })),
    toolSlugs: PUBLIC_TOOLS.map((t) => t.slug),
    cvUpdatedAt: cvUpdatedAt(cv),
    nowUpdatedAt: now?.updatedAt,
  }
}
