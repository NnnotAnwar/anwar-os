"use server"

import { refresh, revalidatePath } from "next/cache"
import { z } from "zod"
import { FilesError } from "@/modules/files/actions"
import { StorageNotConfiguredError } from "@/modules/files/lib/s3"
import { actions, PeopleInputError } from "./actions"
import { confirmPhoto, NotPhotoError, preparePhoto } from "./photos"
import {
  addGiftInput,
  createPersonInput,
  giftIdInput,
  interactionIdInput,
  personIdInput,
  talkedInput,
  updateGiftInput,
  updatePersonInput,
  type Gift,
  type PersonDetail,
} from "./schema"

export type Result<T = void> = { ok: true; value: T } | { ok: false; error: string }

/**
 * Validates with zod, runs the action, and turns failures into a message the
 * UI can show. PeopleInputError / FilesError messages are written for people;
 * anything else is logged and replaced with `fallback`.
 */
async function run<S extends z.ZodType, T>(
  schema: S,
  input: unknown,
  fn: (data: z.output<S>) => Promise<T>,
  fallback: string,
  { refreshPage = true } = {},
): Promise<Result<T>> {
  const parsed = schema.safeParse(input)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? fallback }
  try {
    const value = await fn(parsed.data)
    if (refreshPage) {
      revalidatePath("/app/people")
      refresh()
    }
    return { ok: true, value }
  } catch (error) {
    if (error instanceof PeopleInputError || error instanceof FilesError || error instanceof StorageNotConfiguredError || error instanceof NotPhotoError) {
      return { ok: false, error: error.message }
    }
    console.error("people action failed", error)
    return { ok: false, error: fallback }
  }
}

export async function createPerson(input: unknown): Promise<Result<PersonDetail>> {
  return run(createPersonInput, input, (d) => actions.create.handler(d), "They weren't added. Try again.")
}

export async function updatePerson(input: unknown): Promise<Result<PersonDetail>> {
  return run(updatePersonInput, input, (d) => actions.update.handler(d), "Changes weren't saved. Try again.")
}

/** Called once the Undo window is over (removeWithUndo). */
export async function deletePerson(input: unknown) {
  return run(personIdInput, input, (d) => actions.delete.handler(d), "They weren't deleted. Try again.")
}

/** "Talked today" (or a past conversation), with an optional one-line note. */
export async function logTalk(input: unknown) {
  return run(talkedInput, input, (d) => actions.talked.handler(d), "That wasn't logged. Try again.")
}

export async function deleteInteraction(input: unknown) {
  return run(interactionIdInput, input, (d) => actions.deleteInteraction.handler(d), "That entry wasn't removed. Try again.")
}

export async function addGift(input: unknown): Promise<Result<Gift>> {
  return run(addGiftInput, input, (d) => actions.addGift.handler(d), "The gift idea wasn't added. Try again.")
}

export async function updateGift(input: unknown): Promise<Result<Gift>> {
  return run(updateGiftInput, input, (d) => actions.updateGift.handler(d), "The gift idea wasn't saved. Try again.")
}

export async function deleteGift(input: unknown) {
  return run(giftIdInput, input, (d) => actions.deleteGift.handler(d), "The gift idea wasn't deleted. Try again.")
}

const photoInput = z.object({
  name: z.string().min(1).max(1000),
  size: z.number().int().min(0),
  type: z.string().max(200),
})
const confirmPhotoInput = z.object({ key: z.string().min(1).max(200), name: z.string().min(1).max(1000), folderId: z.uuid() })

/** Step 1 of a photo upload: a presigned PUT into Files → People. */
export async function preparePhotoUpload(input: unknown) {
  return run(photoInput, input, (d) => preparePhoto(d), "The upload couldn't start. Try again.", { refreshPage: false })
}

/** Step 3: records the uploaded photo; the form uses it when saved. */
export async function confirmPhotoUpload(input: unknown): Promise<Result<{ id: string }>> {
  return run(confirmPhotoInput, input, (d) => confirmPhoto(d), "The photo uploaded but wasn't saved. Try again.", { refreshPage: false })
}
