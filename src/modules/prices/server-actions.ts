"use server"

import { refresh, revalidatePath } from "next/cache"
import { z } from "zod"
import { actions, PricesInputError } from "./actions"
import { createWatchInput, updateWatchInput, watchIdInput, type AddResult, type WatchDetail } from "./schema"

export type Result<T = void> = { ok: true; value: T } | { ok: false; error: string }

/**
 * Validates with zod, runs the action, and turns failures into a message the
 * UI can show. PricesInputError messages are written for people; anything
 * else is logged and replaced with `fallback`.
 */
async function run<S extends z.ZodType, T>(schema: S, input: unknown, fn: (data: z.output<S>) => Promise<T>, fallback: string): Promise<Result<T>> {
  const parsed = schema.safeParse(input)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? fallback }
  try {
    const value = await fn(parsed.data)
    revalidatePath("/app/prices")
    refresh()
    return { ok: true, value }
  } catch (error) {
    if (error instanceof PricesInputError) return { ok: false, error: error.message }
    console.error("prices action failed", error)
    return { ok: false, error: fallback }
  }
}

export async function addWatch(input: unknown): Promise<Result<AddResult>> {
  return run(createWatchInput, input, (d) => actions.create.handler(d), "It wasn't added. Try again.")
}

export async function updateWatch(input: unknown): Promise<Result<WatchDetail>> {
  return run(updateWatchInput, input, (d) => actions.update.handler(d), "Changes weren't saved. Try again.")
}

export async function checkWatch(input: unknown): Promise<Result<WatchDetail>> {
  return run(watchIdInput, input, (d) => actions.check.handler(d), "The page couldn't be checked. Try again later.")
}

export async function stopWatch(input: unknown): Promise<Result<WatchDetail>> {
  return run(watchIdInput, input, (d) => actions.stop.handler(d), "It wasn't stopped. Try again.")
}

export async function resumeWatch(input: unknown): Promise<Result<WatchDetail>> {
  return run(watchIdInput, input, (d) => actions.resume.handler(d), "It wasn't resumed. Try again.")
}

/** Called once the Undo window is over (removeWithUndo). */
export async function deleteWatch(input: unknown) {
  return run(watchIdInput, input, (d) => actions.delete.handler(d), "It wasn't deleted. Try again.")
}
