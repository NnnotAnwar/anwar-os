import "server-only"
import { and, eq, isNotNull, isNull } from "drizzle-orm"
import { asPublic } from "@/db"
import { notesNotes as n, projectsProjects as p } from "@/db/schema"
import { createPublishedSlugCheck, type PublicDetailKind } from "@/lib/published-slugs"

/**
 * The slugs of everything /projects/<slug> and /writing/<slug> would show: the
 * same rows as getPublishedProject (src/modules/projects/public.ts) and
 * getPublishedNote (src/modules/notes/public.ts). No viewer, so RLS lets
 * through only the site owner's published rows. Keep the conditions in step.
 */
export async function loadPublishedSlugs(kind: PublicDetailKind): Promise<string[]> {
  if (kind === "projects") {
    const rows = await asPublic((tx) => tx.select({ slug: p.slug }).from(p).where(eq(p.isPublic, true)))
    return rows.map((r) => r.slug)
  }
  const rows = await asPublic((tx) =>
    tx
      .select({ slug: n.slug })
      .from(n)
      .where(and(eq(n.isPublic, true), isNull(n.deletedAt), isNotNull(n.slug))),
  )
  return rows.flatMap((r) => (r.slug ? [r.slug] : []))
}

/** For the proxy: see src/lib/published-slugs.ts. */
export const isPublishedSlug = createPublishedSlugCheck(loadPublishedSlugs)
