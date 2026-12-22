"use server"

import { refresh, revalidatePath } from "next/cache"
import { z } from "zod"
import { actions, ParcelInputError } from "./actions"
import { createParcelInput, parcelIdInput, setStatusInput, updateParcelInput, type CreateResult, type ParcelDetail } from "./schema"

export type Result<T = void> = { ok: true; value: T } | { ok: false; error: string }

/**
 * Validates with zod, runs the action, and turns failures into a message the
 * UI can show. ParcelInputError messages are written for people; anything else
 * is logged and replaced with `fallback`. Every action runs as the signed-in
 * viewer (asViewer), so RLS keeps it to their own parcels.
 */
async function run<S extends z.ZodType, T>(schema: S, input: unknown, fn: (data: z.output<S>) => Promise<T>, fallback: string): Promise<Result<T>> {
  const parsed = schema.safeParse(input)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? fallback }
  try {
    const value = await fn(parsed.data)
    revalidatePath("/app/parcels")
    refresh()
    return { ok: true, value }
  } catch (error) {
    if (error instanceof ParcelInputError) return { ok: false, error: error.message }
    console.error("parcels action failed", error)
    return { ok: false, error: fallback }
  }
}

export async function createParcel(input: unknown): Promise<Result<CreateResult>> {
  return run(createParcelInput, input, (d) => actions.create.handler(d), "It wasn't added. Try again.")
}

export async function updateParcel(input: unknown): Promise<Result<ParcelDetail>> {
  return run(updateParcelInput, input, (d) => actions.update.handler(d), "Changes weren't saved. Try again.")
}

export async function setParcelStatus(input: unknown): Promise<Result<ParcelDetail>> {
  return run(setStatusInput, input, (d) => actions.setStatus.handler(d), "The status wasn't saved. Try again.")
}

export async function refreshParcel(input: unknown): Promise<Result<ParcelDetail>> {
  return run(parcelIdInput, input, (d) => actions.refresh.handler(d), "The carrier couldn't be asked. Try again.")
}

export async function archiveParcel(input: unknown) {
  return run(parcelIdInput, input, (d) => actions.archive.handler(d), "It wasn't archived. Try again.")
}

export async function unarchiveParcel(input: unknown) {
  return run(parcelIdInput, input, (d) => actions.unarchive.handler(d), "It wasn't brought back. Try again.")
}

/** Called once the Undo window is over (removeWithUndo). */
export async function deleteParcel(input: unknown) {
  return run(parcelIdInput, input, (d) => actions.delete.handler(d), "It wasn't deleted. Try again.")
}
