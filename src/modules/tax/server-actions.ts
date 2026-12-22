"use server"

import { refresh, revalidatePath } from "next/cache"
import { z } from "zod"
import { FilesError, actions as files } from "@/modules/files/actions"
import { StorageNotConfiguredError } from "@/modules/files/lib/s3"
import { actions, TaxInputError } from "./actions"
import { findFiles, prepareTaxUpload, toAttached, type PickableFile } from "./files"
import {
  addItemInput,
  attachFilesInput,
  detachFileInput,
  excludeInput,
  itemIdInput,
  reminderInput,
  updateItemInput,
  updateYearInput,
  yearInput,
  yearNumber,
  type AttachedFile,
  type TaxItem,
  type TaxYearDetail,
} from "./schema"

export type Result<T = void> = { ok: true; value: T } | { ok: false; error: string }

/**
 * Validates with zod, runs the action, and turns failures into a message the
 * UI can show. TaxInputError / FilesError messages are written for people;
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
      revalidatePath("/app/tax", "layout")
      refresh()
    }
    return { ok: true, value }
  } catch (error) {
    if (error instanceof TaxInputError || error instanceof FilesError || error instanceof StorageNotConfiguredError) {
      return { ok: false, error: error.message }
    }
    console.error("tax action failed", error)
    return { ok: false, error: fallback }
  }
}

export async function createYear(input: unknown): Promise<Result<TaxYearDetail>> {
  return run(yearInput, input, (d) => actions.createYear.handler(d), "The year wasn't started. Try again.")
}

export async function updateYear(input: unknown): Promise<Result<TaxYearDetail>> {
  return run(updateYearInput, input, (d) => actions.updateYear.handler(d), "That wasn't saved. Try again.")
}

/** Called once the Undo window is over (removeWithUndo). */
export async function deleteYear(input: unknown) {
  return run(yearInput, input, (d) => actions.deleteYear.handler(d), "The year wasn't deleted. Try again.")
}

export async function addItem(input: unknown): Promise<Result<TaxItem>> {
  return run(addItemInput, input, (d) => actions.addItem.handler(d), "The paper wasn't added. Try again.")
}

export async function updateItem(input: unknown): Promise<Result<TaxItem>> {
  return run(updateItemInput, input, (d) => actions.updateItem.handler(d), "That wasn't saved. Try again.")
}

/** Called once the Undo window is over (removeWithUndo). */
export async function deleteItem(input: unknown) {
  return run(itemIdInput, input, (d) => actions.deleteItem.handler(d), "The paper wasn't removed. Try again.")
}

export async function attachFiles(input: unknown): Promise<Result<TaxItem>> {
  return run(attachFilesInput, input, (d) => actions.attachFiles.handler(d), "The files weren't attached. Try again.")
}

export async function detachFile(input: unknown): Promise<Result<TaxItem>> {
  return run(detachFileInput, input, (d) => actions.detachFile.handler(d), "The file wasn't detached. Try again.")
}

export async function setExcluded(input: unknown): Promise<Result<{ excludedCount: number }>> {
  return run(excludeInput, input, (d) => actions.setExcluded.handler(d), "That wasn't saved. Try again.")
}

export async function addReminder(input: unknown): Promise<Result<{ id: string; href: string }>> {
  return run(reminderInput, input, (d) => actions.addReminder.handler(d), "The reminder wasn't added. Try again.")
}

export async function syncReminder(input: unknown): Promise<Result<{ id: string; href: string; dueOn: string }>> {
  return run(reminderInput, input, (d) => actions.syncReminder.handler(d), "The reminder wasn't moved. Try again.")
}

const uploadInput = z.object({
  year: yearNumber,
  name: z.string().min(1).max(1000),
  size: z.number().int().min(0),
  type: z.string().max(200),
})
const confirmInput = z.object({
  itemId: z.uuid(),
  key: z.string().min(1).max(200),
  name: z.string().min(1).max(1000),
  folderId: z.uuid(),
})

/** Step 1 of an upload: a presigned PUT into Files → Taxes → <year>. */
export async function prepareUpload(input: unknown) {
  return run(uploadInput, input, ({ year, ...file }) => prepareTaxUpload(year, file), "The upload couldn't start. Try again.", { refreshPage: false })
}

/** Step 3: records the uploaded file in Files and attaches it to the paper. */
export async function confirmUpload(input: unknown): Promise<Result<AttachedFile>> {
  return run(
    confirmInput,
    input,
    async ({ itemId, ...upload }) => {
      const file = await files.confirmUpload.handler(upload)
      try {
        await actions.attachFiles.handler({ id: itemId, fileIds: [file.id] })
      } catch (error) {
        // The upload shows as failed: don't leave the file behind in Files → Taxes.
        await files.deleteFile.handler({ id: file.id }).catch(() => undefined)
        throw error
      }
      return toAttached(file)
    },
    "The file uploaded but wasn't saved. Try again.",
  )
}

/** The "Choose from Files" picker: matching files, or the most recent ones. */
export async function searchFiles(input: unknown): Promise<Result<PickableFile[]>> {
  return run(z.object({ query: z.string().max(100) }), input, (d) => findFiles(d.query), "Files couldn't be listed. Try again.", {
    refreshPage: false,
  })
}
