/**
 * An edit whose item is gone: deleted on this page earlier (Back brings the
 * editor back as it was), in another tab, on another device, or by a bot.
 * Retrying can't help, so a save action answers with GONE and the editor's
 * autosave stops (src/lib/use-autosave.ts) instead of blaming the connection.
 */
export class ItemGoneError extends Error {}

export const GONE_MESSAGE = "This item was deleted"

/** What a save action returns for an item that's gone. */
export const GONE = { ok: false, error: GONE_MESSAGE, gone: true } as const
