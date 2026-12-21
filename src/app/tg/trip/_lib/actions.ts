"use server"

import { z } from "zod"
import { getViewer } from "@/core/auth"
import { actions as files } from "@/modules/files/actions"
import { StorageNotConfiguredError } from "@/modules/files/lib/s3"

export type TicketLink = { ok: true; url: string } | { ok: false; error: string }

const input = z.object({ fileId: z.uuid() })

/**
 * A ticket's file for the Trip Mini App: the files module's own presigned
 * download URL (60 s, inline for PDFs and images), looked up through RLS.
 * Inside Telegram the page hands it to Telegram.WebApp.openLink, so the system
 * browser or viewer opens it without needing the app's session cookie.
 */
export async function ticketLink(raw: unknown): Promise<TicketLink> {
  const parsed = input.safeParse(raw)
  if (!parsed.success) return { ok: false, error: "That ticket can't be opened." }
  if (!(await getViewer())) return { ok: false, error: "Sign in again to open tickets." }
  try {
    const url = await files.downloadUrl.handler({ id: parsed.data.fileId, inline: true })
    return url ? { ok: true, url } : { ok: false, error: "That file isn't in Files anymore." }
  } catch (error) {
    if (error instanceof StorageNotConfiguredError) return { ok: false, error: error.message }
    console.error("tg trip: ticket link failed", error)
    return { ok: false, error: "The ticket didn't open. Try again." }
  }
}
