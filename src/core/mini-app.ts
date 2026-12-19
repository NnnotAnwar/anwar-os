import "server-only"
import { redirect } from "next/navigation"
import { getViewer, type Viewer } from "@/core/auth"
import { safeMiniAppNext } from "@/lib/telegram-mini-app"

/**
 * requireViewer() for Telegram Mini App pages: the same session check (and so
 * the same RLS scoping for everything after it), but a signed-out visitor goes
 * back to /tg, which signs in with Telegram, instead of to /login.
 */
export async function requireMiniAppViewer(path: string): Promise<Viewer> {
  const viewer = await getViewer()
  if (viewer) return viewer
  const next = safeMiniAppNext(path)
  redirect(next ? `/tg?next=${encodeURIComponent(next)}` : "/tg")
}
