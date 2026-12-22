"use server"

import { refresh, revalidatePath } from "next/cache"
import { z } from "zod"
import { FilesError } from "@/modules/files/actions"
import { StorageNotConfiguredError } from "@/modules/files/lib/s3"
import { actions, WarrantyInputError } from "./actions"
import { confirmFile, findFiles, prepareFile, type PickableFile } from "./files"
import {
  addClaimInput,
  attachFilesInput,
  claimIdInput,
  createItemInput,
  detachFileInput,
  itemIdInput,
  recentExpensesInput,
  setFileKindInput,
  updateClaimInput,
  updateItemInput,
  type ExpenseOption,
  type LinkedFile,
  type WarrantyDetail,
} from "./schema"

export type Result<T = void> = { ok: true; value: T } | { ok: false; error: string }

/**
 * Validates with zod, runs the action, and turns failures into a message the
 * UI can show. WarrantyInputError / FilesError messages are written for
 * people; anything else is logged and replaced with `fallback`.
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
      revalidatePath("/app/warranties")
      refresh()
    }
    return { ok: true, value }
  } catch (error) {
    if (error instanceof WarrantyInputError || error instanceof FilesError || error instanceof StorageNotConfiguredError) {
      return { ok: false, error: error.message }
    }
    console.error("warranties action failed", error)
    return { ok: false, error: fallback }
  }
}

export async function createWarranty(input: unknown): Promise<Result<WarrantyDetail>> {
  return run(createItemInput, input, (d) => actions.create.handler(d), "It wasn't added. Try again.")
}

export async function updateWarranty(input: unknown): Promise<Result<WarrantyDetail>> {
  return run(updateItemInput, input, (d) => actions.update.handler(d), "Changes weren't saved. Try again.")
}

/** Called once the Undo window is over (removeWithUndo). */
export async function deleteWarranty(input: unknown) {
  return run(itemIdInput, input, (d) => actions.delete.handler(d), "It wasn't deleted. Try again.")
}

export async function attachWarrantyFiles(input: unknown): Promise<Result<LinkedFile[]>> {
  return run(attachFilesInput, input, (d) => actions.attachFiles.handler(d), "The file wasn't linked. Try again.")
}

/** Called once the Undo window is over (removeWithUndo). */
export async function detachWarrantyFile(input: unknown) {
  return run(detachFileInput, input, (d) => actions.detachFile.handler(d), "The file wasn't unlinked. Try again.")
}

export async function setWarrantyFileKind(input: unknown) {
  return run(setFileKindInput, input, (d) => actions.setFileKind.handler(d), "That wasn't saved. Try again.")
}

export async function addWarrantyClaim(input: unknown): Promise<Result<WarrantyDetail>> {
  return run(addClaimInput, input, (d) => actions.addClaim.handler(d), "The claim wasn't saved. Try again.")
}

export async function updateWarrantyClaim(input: unknown): Promise<Result<WarrantyDetail>> {
  return run(updateClaimInput, input, (d) => actions.updateClaim.handler(d), "The claim wasn't saved. Try again.")
}

/** Called once the Undo window is over (removeWithUndo). */
export async function deleteWarrantyClaim(input: unknown) {
  return run(claimIdInput, input, (d) => actions.deleteClaim.handler(d), "The claim wasn't deleted. Try again.")
}

/** The "Paid with" picker: recent Budget expenses (Budget's own list action). */
export async function searchExpenses(input: unknown): Promise<Result<ExpenseOption[]>> {
  return run(recentExpensesInput, input, (d) => actions.recentExpenses.handler(d), "Budget couldn't be listed. Try again.", { refreshPage: false })
}

const uploadInput = z.object({ name: z.string().min(1).max(1000), size: z.number().int().min(0), type: z.string().max(200) })
const confirmInput = z.object({ key: z.string().min(1).max(200), name: z.string().min(1).max(1000), folderId: z.uuid() })

/** Step 1 of an upload: a presigned PUT into Files → Warranties. */
export async function prepareWarrantyUpload(input: unknown) {
  return run(uploadInput, input, (d) => prepareFile(d), "The upload couldn't start. Try again.", { refreshPage: false })
}

/** Step 3: records the uploaded file; the caller links it (form or the purchase's page). */
export async function confirmWarrantyUpload(input: unknown): Promise<Result<PickableFile>> {
  return run(confirmInput, input, (d) => confirmFile(d), "The file uploaded but wasn't saved. Try again.", { refreshPage: false })
}

/** The "Choose from Files" picker: matching files, or the most recent ones. */
export async function searchWarrantyFiles(input: unknown): Promise<Result<PickableFile[]>> {
  return run(z.object({ query: z.string().max(100) }), input, (d) => findFiles(d.query), "Files couldn't be listed. Try again.", { refreshPage: false })
}
