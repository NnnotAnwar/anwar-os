import type { MetadataRoute } from "next"
import { connection } from "next/server"
import { sitemapEntries } from "@/lib/sitemap"
import { deployedAt, loadSitemapInput } from "@/lib/sitemap-data"

/**
 * Public pages plus every published case study and note, each with a lastmod
 * (src/lib/sitemap.ts decides what's listed). Request time (the build has no
 * database); the reads themselves are cached and dropped on the owner's edits.
 * IndexNow (src/modules/ops/indexnow.ts) submits from the same data.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  await connection()
  // A database hiccup shouldn't take the static part of the sitemap down with it.
  const input = await loadSitemapInput({ tolerant: true })
  return sitemapEntries({ ...input, deployedAt: deployedAt() })
}
