import "server-only"
import { z } from "zod"
import { SEARCH_MAX_QUERY } from "@/core/search-rank"
import { actions as cv } from "@/modules/cv/actions"
import { actions as ideas } from "@/modules/ideas/actions"
import { actions as links } from "@/modules/links/actions"
import { actions as notes } from "@/modules/notes/actions"
import { actions as projects } from "@/modules/projects/actions"
import { actions as tasks } from "@/modules/tasks/actions"
import {
  INLINE_LIMIT,
  INLINE_PER_SOURCE,
  ideaItem,
  linkItem,
  noteItem,
  pageItems,
  pageMatches,
  projectItem,
  rankItems,
  taskItem,
  withoutKeywords,
  type InlineItem,
} from "./lib/inline"

// osbot's inline mode: the owner types "@osbot coffee" in any chat and picks an
// item to send there. Runs inside actAs(owner) (api.ts), so every action reads
// through RLS as the owner. Only the modules below are ever asked: what may be
// shared, and how, is lib/inline.ts.

function baseUrl() {
  return (process.env.BETTER_AUTH_URL ?? "").replace(/\/+$/, "")
}

/** Empty `q`: a few defaults (recent links, published writing, the public pages). */
export const inlineInput = z.object({ q: z.string().trim().max(SEARCH_MAX_QUERY, "That's too long to search for.").default("") })

const DEFAULT_LINKS = 6
const DEFAULT_ARTICLES = 6

type Source = { id: string; load: () => Promise<InlineItem[]> }

async function settle(sources: Source[]) {
  const failed: string[] = []
  const answers = await Promise.all(
    sources.map(async (source) => {
      try {
        return await source.load()
      } catch (error) {
        failed.push(source.id)
        console.error(`osbot inline: ${source.id} failed`, error)
        return []
      }
    }),
  )
  return { answers, failed }
}

async function cvProfile() {
  const { profile } = await cv.get.handler({})
  return profile ? { fullName: profile.fullName, headline: profile.headline, isPublic: profile.isPublic } : null
}

export async function inline({ q }: z.infer<typeof inlineInput>): Promise<{ query: string; items: InlineItem[]; failed: string[] }> {
  const base = baseUrl()
  const query = q.trim()

  if (!query) {
    const { answers, failed } = await settle([
      { id: "links", load: async () => (await links.list.handler({ limit: DEFAULT_LINKS })).map(linkItem) },
      {
        id: "notes",
        load: async () => {
          // Published notes, newest first (list orders by the last edit).
          const rows = await notes.list.handler({ limit: 200 })
          return rows
            .filter((n) => n.isPublic && n.slug)
            .sort((a, b) => (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""))
            .slice(0, DEFAULT_ARTICLES)
            .map((n) => noteItem(n, base))
        },
      },
      { id: "pages", load: async () => pageItems(await cvProfile(), base).map(withoutKeywords) },
    ])
    return { query, items: answers.flat().slice(0, INLINE_LIMIT), failed }
  }

  const limit = INLINE_PER_SOURCE
  const { answers, failed } = await settle([
    { id: "links", load: async () => (await links.list.handler({ query, limit })).map(linkItem) },
    { id: "notes", load: async () => (await notes.list.handler({ query, limit })).map((n) => noteItem(n, base, query)) },
    {
      id: "projects",
      load: async () => (await projects.list.handler({ query, limit: 200 })).map((p) => projectItem(p, base)).filter((p) => p !== null).slice(0, limit),
    },
    { id: "pages", load: async () => pageItems(await cvProfile(), base).filter((p) => pageMatches(query, [p.title, ...p.keywords])).map(withoutKeywords) },
    { id: "ideas", load: async () => (await ideas.list.handler({ query, limit })).map((i) => ideaItem(i, query)) },
    { id: "tasks", load: async () => (await tasks.search.handler({ query, limit })).map((t) => taskItem(t, query)) },
  ])
  return { query, items: rankItems(query, answers), failed }
}
