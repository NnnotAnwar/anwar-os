"use server"

import { refresh, revalidatePath } from "next/cache"
import { z } from "zod"
import { hasModule, runModuleAction } from "@/core/module-actions"
import { FilesError } from "@/modules/files/actions"
import { StorageNotConfiguredError } from "@/modules/files/lib/s3"
import { PricesInputError } from "@/modules/prices/actions"
import { actions, PeopleInputError } from "./actions"
import { confirmPhoto, NotPhotoError, preparePhoto } from "./photos"
import {
  addGiftInput,
  createPersonInput,
  giftIdInput,
  giftWatchInput,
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
    if (error instanceof PeopleInputError || error instanceof PricesInputError || error instanceof FilesError || error instanceof StorageNotConfiguredError || error instanceof NotPhotoError) {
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

/**
 * The "Watch price" toggle on a gift idea with a link: hands the link to the
 * Price watch module (checked right away) or stops its watch.
 */
export async function setGiftWatch(input: unknown): Promise<Result<{ watching: boolean; unavailable: boolean }>> {
  return run(
    giftWatchInput,
    input,
    async ({ id, on }) => {
      if (!(await hasModule("prices"))) throw new PeopleInputError("Price watch isn't available.")
      if (!on) {
        await runModuleAction("prices", "unwatchGift", { giftId: id })
        return { watching: false, unavailable: false }
      }
      // updateGift with no fields reads the gift as it is (and fails if it's gone).
      const gift = await actions.updateGift.handler({ id })
      if (!gift.url) throw new PeopleInputError("Add a link to the gift idea first.")
      const { watch } = await runModuleAction<{ watch: { status: string } }>("prices", "watchGift", { giftId: id, url: gift.url })
      revalidatePath("/app/prices")
      return { watching: true, unavailable: watch.status === "unavailable" }
    },
    "The price watch wasn't changed. Try again.",
  )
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
