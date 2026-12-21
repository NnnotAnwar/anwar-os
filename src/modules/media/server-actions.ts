"use server"

import { revalidatePath, updateTag } from "next/cache"
import { redirect } from "next/navigation"
import { NOW_PUBLIC_TAG } from "@/modules/now/schema"
import { actions, MediaInputError } from "./actions"
import {
  createMediaInput,
  lookupMediaInput,
  mediaIdInput,
  setMediaOnNowInput,
  setMediaProgressInput,
  setMediaStatusInput,
  updateMediaInput,
  type MediaItem,
  type MediaKind,
  type MediaLookup,
  type MediaStatus,
} from "./schema"

export type MediaSaveResult = { ok: true; id: string; updatedAt: string } | { ok: false; error: string }
export type MediaItemResult = { ok: true; item: MediaItem } | { ok: false; error: string }
export type MediaWriteResult = { ok: true } | { ok: false; error: string }
export type MediaLookupResult = ({ ok: true } & MediaLookup) | { ok: false; error: string }

function firstIssue(error: { issues: { message: string }[] }) {
  return error.issues[0]?.message ?? "Check the details and try again."
}

/**
 * The list and the editor show every change; the public /now page (and the
 * Now settings, which list what's in progress) only the ones that touched an
 * item in progress. The action itself already dropped /now's cache for those;
 * updateTag here lets this request read its own write.
 */
function changed(nowPage: boolean) {
  revalidatePath("/app/media")
  if (nowPage) {
    updateTag(NOW_PUBLIC_TAG)
    revalidatePath("/app/now")
  }
}

/** The editor's autosave: creates on the first save (id null), then updates. */
export async function saveMedia(id: string | null, input: unknown): Promise<MediaSaveResult> {
  try {
    if (!id) {
      const parsed = createMediaInput.safeParse(input)
      if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
      const created = await actions.create.handler(parsed.data)
      changed(created.nowPage)
      return { ok: true, id: created.id, updatedAt: created.updatedAt }
    }
    const parsed = updateMediaInput.safeParse({ ...(input as object), id })
    if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
    const saved = await actions.update.handler(parsed.data)
    changed(saved.nowPage)
    return { ok: true, id, updatedAt: saved.updatedAt }
  } catch (error) {
    if (error instanceof MediaInputError) return { ok: false, error: error.message }
    return { ok: false, error: "Changes weren't saved. Check your connection; they retry on the next edit." }
  }
}

/** From the list: Start, Finished, Drop… Dates fill themselves in (actions.setStatus). */
export async function setMediaStatus(input: { id: string; status: MediaStatus; rating?: number | null }): Promise<MediaItemResult> {
  const parsed = setMediaStatusInput.safeParse(input)
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
  try {
    const { item, nowPage } = await actions.setStatus.handler(parsed.data)
    changed(nowPage)
    return { ok: true, item }
  } catch (error) {
    if (error instanceof MediaInputError) return { ok: false, error: error.message }
    return { ok: false, error: "The status didn't change. Check your connection and try again." }
  }
}

export async function setMediaProgress(input: {
  id: string
  currentPage?: number | null
  totalPages?: number | null
  season?: number | null
  episode?: number | null
}): Promise<MediaItemResult> {
  const parsed = setMediaProgressInput.safeParse(input)
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
  try {
    const { item, nowPage } = await actions.setProgress.handler(parsed.data)
    changed(nowPage)
    return { ok: true, item }
  } catch (error) {
    if (error instanceof MediaInputError) return { ok: false, error: error.message }
    return { ok: false, error: "Progress wasn't saved. Check your connection and try again." }
  }
}

/** The editor's and the Now settings' "Show on /now" switch. Applies at once. */
export async function setMediaOnNow(input: { id: string; value: boolean }): Promise<MediaWriteResult> {
  const parsed = setMediaOnNowInput.safeParse(input)
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
  try {
    const { nowPage } = await actions.setShowOnNow.handler(parsed.data)
    changed(nowPage)
    return { ok: true }
  } catch (error) {
    if (error instanceof MediaInputError) return { ok: false, error: error.message }
    return { ok: false, error: "That didn't change. Check your connection and try again." }
  }
}

/** Called when the Undo toast expires, so a mistaken delete costs nothing. */
export async function deleteMedia(input: { id: string }): Promise<MediaWriteResult> {
  const parsed = mediaIdInput.safeParse(input)
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
  try {
    const { nowPage } = await actions.delete.handler(parsed.data)
    changed(nowPage)
    return { ok: true }
  } catch {
    return { ok: false, error: "It wasn't deleted. Check your connection and try again." }
  }
}

/** From the editor: delete and go back to the list (a failure stays put and says why). */
export async function deleteMediaAndReturn(input: { id: string }): Promise<MediaWriteResult> {
  const result = await deleteMedia(input)
  if (!result.ok) return result
  redirect("/app/media")
}

/** "Find a book / film / series" in the editor. A source that's down answers `unavailable`, never an error. */
export async function lookupMedia(input: { kind: MediaKind; query: string }): Promise<MediaLookupResult> {
  const parsed = lookupMediaInput.safeParse(input)
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
  const found = await actions.lookup.handler(parsed.data)
  return { ok: true, ...found }
}
