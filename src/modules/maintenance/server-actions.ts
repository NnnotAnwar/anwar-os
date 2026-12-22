"use server"

import { refresh, revalidatePath } from "next/cache"
import { z } from "zod"
import { FilesError } from "@/modules/files/actions"
import { StorageNotConfiguredError } from "@/modules/files/lib/s3"
import { actions, MaintenanceInputError } from "./actions"
import { confirmReceipt, findReceipts, prepareReceipt, type ReceiptFile } from "./receipts"
import {
  createItemInput,
  doneInput,
  itemIdInput,
  logIdInput,
  skipInput,
  snoozeInput,
  unsnoozeInput,
  updateItemInput,
  updateLogInput,
  type ActionResult,
  type ItemDetail,
  type LogEntry,
} from "./schema"

export type Result<T = void> = { ok: true; value: T } | { ok: false; error: string }

/**
 * Validates with zod, runs the action, and turns failures into a message the
 * UI can show. MaintenanceInputError / FilesError messages are written for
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
      revalidatePath("/app/maintenance")
      refresh()
    }
    return { ok: true, value }
  } catch (error) {
    if (error instanceof MaintenanceInputError || error instanceof FilesError || error instanceof StorageNotConfiguredError) {
      return { ok: false, error: error.message }
    }
    console.error("maintenance action failed", error)
    return { ok: false, error: fallback }
  }
}

export async function createItem(input: unknown): Promise<Result<ItemDetail>> {
  return run(createItemInput, input, (d) => actions.create.handler(d), "It wasn't added. Try again.")
}

export async function updateItem(input: unknown): Promise<Result<ItemDetail>> {
  return run(updateItemInput, input, (d) => actions.update.handler(d), "Changes weren't saved. Try again.")
}

export async function markItemDone(input: unknown): Promise<Result<ActionResult>> {
  return run(doneInput, input, (d) => actions.done.handler(d), "It wasn't marked done. Try again.")
}

export async function skipItem(input: unknown): Promise<Result<ActionResult>> {
  return run(skipInput, input, (d) => actions.skip.handler(d), "It wasn't skipped. Try again.")
}

export async function snoozeItem(input: unknown): Promise<Result<ActionResult & { previousSnooze: string | null }>> {
  return run(snoozeInput, input, (d) => actions.snooze.handler(d), "It wasn't snoozed. Try again.")
}

export async function unsnoozeItem(input: unknown): Promise<Result<ActionResult>> {
  return run(unsnoozeInput, input, (d) => actions.unsnooze.handler(d), "The snooze wasn't cleared. Try again.")
}

export async function undoEntry(input: unknown): Promise<Result<ActionResult>> {
  return run(logIdInput, input, (d) => actions.undo.handler(d), "It couldn't be undone. Try again.")
}

export async function updateEntry(input: unknown): Promise<Result<LogEntry>> {
  return run(updateLogInput, input, (d) => actions.updateLog.handler(d), "The entry wasn't saved. Try again.")
}

/** Called once the Undo window is over (removeWithUndo). */
export async function deleteEntry(input: unknown) {
  return run(logIdInput, input, (d) => actions.deleteLog.handler(d), "The entry wasn't deleted. Try again.")
}

export async function logEntryExpense(input: unknown): Promise<Result<{ id: string; href: string }>> {
  return run(logIdInput, input, (d) => actions.logExpense.handler(d), "The expense wasn't logged in Budget. Try again.")
}

/** Called once the Undo window is over (removeWithUndo). */
export async function deleteItem(input: unknown) {
  return run(itemIdInput, input, (d) => actions.delete.handler(d), "It wasn't deleted. Try again.")
}

const uploadInput = z.object({ name: z.string().min(1).max(1000), size: z.number().int().min(0), type: z.string().max(200) })
const confirmInput = z.object({ key: z.string().min(1).max(200), name: z.string().min(1).max(1000), folderId: z.uuid() })

/** Step 1 of a receipt upload: a presigned PUT into Files → Receipts. */
export async function prepareReceiptUpload(input: unknown) {
  return run(uploadInput, input, (d) => prepareReceipt(d), "The upload couldn't start. Try again.", { refreshPage: false })
}

/** Step 3: records the uploaded file; the Done sheet attaches it when saved. */
export async function confirmReceiptUpload(input: unknown): Promise<Result<ReceiptFile>> {
  return run(confirmInput, input, (d) => confirmReceipt(d), "The receipt uploaded but wasn't saved. Try again.", { refreshPage: false })
}

/** The "Choose from Files" picker: matching files, or the most recent ones. */
export async function searchReceipts(input: unknown): Promise<Result<ReceiptFile[]>> {
  return run(z.object({ query: z.string().max(100) }), input, (d) => findReceipts(d.query), "Files couldn't be listed. Try again.", {
    refreshPage: false,
  })
}
