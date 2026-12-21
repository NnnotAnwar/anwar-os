import "server-only"
import { MediaInputError } from "@/modules/media/actions"
import { OsbotApiError, osbotRoute, parseInput } from "./api"
import { finishMedia, logMedia, mediaCard, mediaDoneInput, mediaProgressInput } from "./media"

// /api/internal/osbot/media/*: osbot's /reading card (media.ts). Signed and run
// as the site owner like every osbot endpoint (api.ts).

/** An item that is gone is a 404 the bot shows as "Not there any more". */
async function changing<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (error instanceof MediaInputError) throw new OsbotApiError(404, "gone", error.message)
    throw error
  }
}

/** GET media: in progress → { items: [{ id, kind, emoji, title, creator, label, percent, next, … }], total, year, url }. */
export const mediaGET = osbotRoute(async ({ owner }) => mediaCard(owner.timezone))

/** POST media/progress { id, page, totalPages? } | { id, nextEpisode: true } → { item, …the card }. */
export const mediaProgressPOST = osbotRoute(async ({ body, owner }) =>
  changing(() => logMedia(parseInput(mediaProgressInput, body), owner.timezone)),
)

/** POST media/done { id, rating?: 1–5 | null } → { item, …the card }. */
export const mediaDonePOST = osbotRoute(async ({ body, owner }) =>
  changing(() => finishMedia(parseInput(mediaDoneInput, body), owner.timezone)),
)
