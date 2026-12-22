"use server"

import { refresh } from "next/cache"
import { z } from "zod"
import { actions, savedBoards, TransportInputError, TransportOffError, type Boards } from "./actions"
import { GolemioError } from "./client"
import { moveStopInput, platformsInput, saveStopInput, searchInput, stopIdInput, type PlatformPreview, type SavedStop, type StopMatch } from "./schema"

export type Result<T = void> = { ok: true; value: T } | { ok: false; error: string }

/**
 * Validates with zod, runs the action, and turns failures into a message the
 * UI can show. Messages written for people (TransportInputError, "departures
 * are off", Golemio refusing the key) pass through; anything else is logged
 * and replaced with `fallback`.
 */
async function run<S extends z.ZodType, T>(schema: S, input: unknown, fn: (data: z.output<S>) => Promise<T>, fallback: string, { refreshPage = false } = {}): Promise<Result<T>> {
  const parsed = schema.safeParse(input)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? fallback }
  try {
    const value = await fn(parsed.data)
    if (refreshPage) refresh()
    return { ok: true, value }
  } catch (error) {
    if (error instanceof TransportInputError || error instanceof TransportOffError) return { ok: false, error: error.message }
    if (error instanceof GolemioError && (error.status === 401 || error.status === 403)) return { ok: false, error: error.message }
    console.warn("transport action failed:", error instanceof Error ? error.message : error)
    return { ok: false, error: fallback }
  }
}

/** Live boards for Today's tile or the page, polled every 30 s while visible. */
export async function liveBoards(scope: "today" | "page"): Promise<Result<Boards>> {
  try {
    return { ok: true, value: await savedBoards(scope === "today" ? { today: true, limit: 4 } : { limit: 8 }) }
  } catch (error) {
    console.warn("transport: live boards failed:", error instanceof Error ? error.message : error)
    return { ok: false, error: "Departures didn't load." }
  }
}

export async function findStops(query: string): Promise<Result<StopMatch[]>> {
  return run(searchInput, { query }, (d) => actions.searchStops.handler(d), "Stop search is unavailable right now. Try again in a minute.")
}

export async function platformPreview(stopIds: string[]): Promise<Result<PlatformPreview[]>> {
  return run(platformsInput, { stopIds }, (d) => actions.platforms.handler(d), "Couldn't load what leaves from here.")
}

export async function saveStop(input: unknown): Promise<Result<SavedStop>> {
  return run(saveStopInput, input, (d) => actions.saveStop.handler(d), "The stop wasn't saved. Try again.", { refreshPage: true })
}

export async function removeStop(input: unknown): Promise<Result<{ id: string }>> {
  return run(stopIdInput, input, (d) => actions.removeStop.handler(d), "The stop wasn't removed. Try again.", { refreshPage: true })
}

export async function moveStop(input: unknown): Promise<Result<SavedStop[]>> {
  return run(moveStopInput, input, (d) => actions.moveStop.handler(d), "The order wasn't saved. Try again.", { refreshPage: true })
}
