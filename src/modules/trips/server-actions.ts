"use server"

import { refresh, revalidatePath } from "next/cache"
import { z } from "zod"
import { FilesError, actions as files } from "@/modules/files/actions"
import { StorageNotConfiguredError } from "@/modules/files/lib/s3"
import type { FileItem } from "@/modules/files/schema"
import { actions, tripFolder, TripInputError } from "./actions"
import {
  addItemInput,
  addPackingInput,
  applyTemplateInput,
  attachFilesInput,
  createTripInput,
  detachFileInput,
  itemIdInput,
  packingItemIdInput,
  renamePackingInput,
  resetPackingInput,
  saveTemplateInput,
  setCoverInput,
  setDocumentsInput,
  setPackedInput,
  templateIdInput,
  tripIdInput,
  updateItemInput,
  updateTripInput,
  type AttachedFile,
  type PackingTemplate,
  type TripDetail,
} from "./schema"

export type Result<T = void> = { ok: true; value: T } | { ok: false; error: string }

/**
 * Validates with zod, runs the action, and turns failures into a message the
 * UI can show. TripInputError / FilesError messages are written for people;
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
      revalidatePath("/app/trips")
      refresh()
    }
    return { ok: true, value }
  } catch (error) {
    if (error instanceof TripInputError || error instanceof FilesError || error instanceof StorageNotConfiguredError) {
      return { ok: false, error: error.message }
    }
    console.error("trips action failed", error)
    return { ok: false, error: fallback }
  }
}

export async function createTrip(input: unknown): Promise<Result<TripDetail>> {
  return run(createTripInput, input, (d) => actions.create.handler(d), "The trip wasn't added. Try again.")
}

export async function updateTrip(input: unknown): Promise<Result<TripDetail>> {
  return run(updateTripInput, input, (d) => actions.update.handler(d), "Changes weren't saved. Try again.")
}

/** Called once the Undo window is over (removeWithUndo). */
export async function deleteTrip(input: unknown) {
  return run(tripIdInput, input, (d) => actions.delete.handler(d), "The trip wasn't deleted. Try again.")
}

export async function addItem(input: unknown) {
  return run(addItemInput, input, (d) => actions.addItem.handler(d), "The item wasn't added. Try again.")
}

export async function updateItem(input: unknown) {
  return run(updateItemInput, input, (d) => actions.updateItem.handler(d), "Changes weren't saved. Try again.")
}

export async function deleteItem(input: unknown) {
  return run(itemIdInput, input, (d) => actions.deleteItem.handler(d), "The item wasn't removed. Try again.")
}

export async function attachFiles(input: unknown) {
  return run(attachFilesInput, input, (d) => actions.attachFiles.handler(d), "The files weren't attached. Try again.")
}

export async function detachFile(input: unknown) {
  return run(detachFileInput, input, (d) => actions.detachFile.handler(d), "The file wasn't detached. Try again.")
}

export async function setDocuments(input: unknown) {
  return run(setDocumentsInput, input, (d) => actions.setDocuments.handler(d), "The documents weren't saved. Try again.")
}

export async function addPacking(input: unknown) {
  return run(addPackingInput, input, (d) => actions.addPacking.handler(d), "The items weren't added. Try again.")
}

export async function setPacked(input: unknown) {
  return run(setPackedInput, input, (d) => actions.setPacked.handler(d), "That didn't save. Try again.")
}

export async function renamePacking(input: unknown) {
  return run(renamePackingInput, input, (d) => actions.renamePacking.handler(d), "That didn't save. Try again.")
}

/** Called once the Undo window is over. */
export async function deletePacking(input: unknown) {
  return run(packingItemIdInput, input, (d) => actions.deletePacking.handler(d), "The item wasn't removed. Try again.")
}

export async function resetPacking(input: unknown) {
  return run(resetPackingInput, input, (d) => actions.resetPacking.handler(d), "That didn't work. Try again.")
}

export async function listTemplates(): Promise<Result<PackingTemplate[]>> {
  return run(z.object({}), {}, () => actions.templates.handler({}), "Templates couldn't be loaded. Try again.", { refreshPage: false })
}

export async function applyTemplate(input: unknown) {
  return run(applyTemplateInput, input, (d) => actions.applyTemplate.handler(d), "The template wasn't added. Try again.")
}

export async function saveTemplate(input: unknown) {
  return run(saveTemplateInput, input, (d) => actions.saveTemplate.handler(d), "The template wasn't saved. Try again.", { refreshPage: false })
}

export async function deleteTemplate(input: unknown) {
  return run(templateIdInput, input, (d) => actions.deleteTemplate.handler(d), "The template wasn't deleted. Try again.", { refreshPage: false })
}

export async function setCover(input: unknown) {
  return run(setCoverInput, input, (d) => actions.setCover.handler(d), "The cover wasn't saved. Try again.")
}

// --- uploads: the files module's own two steps, into the trip's folder -------------------

const uploadInput = z.object({
  tripId: z.uuid(),
  name: z.string().min(1).max(1000),
  size: z.number().int().min(0),
  type: z.string().max(200),
})
const confirmInput = z.object({
  tripId: z.uuid(),
  key: z.string().min(1).max(200),
  name: z.string().min(1).max(1000),
  folderId: z.uuid(),
  /** Attach it as a ticket (true) or just store it (a cover picture). */
  attach: z.boolean().default(true),
})

const toAttached = (file: FileItem): AttachedFile => ({
  id: file.id,
  name: file.name,
  size: file.size,
  mime: file.mime,
})

/** Step 1: a presigned PUT into Files → Trips → <trip>, the folder made on first use. */
export async function prepareTripUpload(input: unknown) {
  return run(
    uploadInput,
    input,
    async ({ tripId, ...file }) => {
      const folderId = await tripFolder(tripId)
      return {
        ...(await files.prepareUpload.handler({ ...file, folderId })),
        folderId,
      }
    },
    "The upload couldn't start. Try again.",
    { refreshPage: false },
  )
}

/** Step 3: records the uploaded file and attaches it to the trip. */
export async function confirmTripUpload(input: unknown): Promise<Result<AttachedFile>> {
  return run(
    confirmInput,
    input,
    async ({ tripId, attach, ...upload }) => {
      const file = await files.confirmUpload.handler(upload)
      if (attach) {
        try {
          await actions.attachFiles.handler({ id: tripId, fileIds: [file.id] })
        } catch (error) {
          // The upload shows as failed: don't leave the file behind in Files → Trips.
          await files.deleteFile.handler({ id: file.id }).catch(() => undefined)
          throw error
        }
      }
      return toAttached(file)
    },
    "The file uploaded but wasn't saved. Try again.",
  )
}

export type PickableFile = AttachedFile & { folderName: string | null }

/** The "Choose from Files" picker: matching files, or the most recent ones. */
export async function searchFiles(input: unknown): Promise<Result<PickableFile[]>> {
  return run(
    z.object({ query: z.string().max(100) }),
    input,
    async ({ query }) => {
      if (query.trim()) {
        const hits = await files.search.handler({ query, limit: 30 })
        return hits
          .filter((hit) => hit.kind === "file")
          .map((hit) => ({
            ...toAttached(hit as FileItem),
            folderName: hit.folderName,
          }))
      }
      const recent = await files.recent.handler({ limit: 30 })
      return recent.filter((item): item is FileItem => item.kind === "file").map((file) => ({ ...toAttached(file), folderName: null }))
    },
    "Files couldn't be listed. Try again.",
    { refreshPage: false },
  )
}
