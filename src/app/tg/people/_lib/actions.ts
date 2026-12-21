"use server"

import { z } from "zod"
import { getViewer } from "@/core/auth"
import { actions } from "@/modules/people/actions"
import type { PersonDetail, PersonItem } from "@/modules/people/schema"

type Result<T> = { ok: true; value: T } | { ok: false; error: string }

const SEARCH_LIMIT = 20

/**
 * The People Mini App's search and its person card: the people module's own
 * list (name, tags, notes, contacts) and get, read-only, through RLS.
 */
export async function searchPeople(raw: unknown): Promise<Result<PersonItem[]>> {
  const parsed = z.object({ query: z.string().trim().min(1).max(100) }).safeParse(raw)
  if (!parsed.success) return { ok: true, value: [] }
  if (!(await getViewer())) return { ok: false, error: "Sign in again to search." }
  try {
    const { people } = await actions.list.handler({ query: parsed.data.query, limit: SEARCH_LIMIT })
    return { ok: true, value: people }
  } catch (error) {
    console.error("tg people: search failed", error)
    return { ok: false, error: "Search didn't work. Try again." }
  }
}

export async function personCard(raw: unknown): Promise<Result<PersonDetail>> {
  const parsed = z.object({ id: z.uuid() }).safeParse(raw)
  if (!parsed.success) return { ok: false, error: "That person isn't in People anymore." }
  if (!(await getViewer())) return { ok: false, error: "Sign in again to see them." }
  try {
    const person = await actions.get.handler({ id: parsed.data.id })
    return person ? { ok: true, value: person } : { ok: false, error: "That person isn't in People anymore." }
  } catch (error) {
    console.error("tg people: person failed", error)
    return { ok: false, error: "They didn't load. Try again." }
  }
}
