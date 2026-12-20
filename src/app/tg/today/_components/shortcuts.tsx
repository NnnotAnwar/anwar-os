import { Suspense, type ReactNode } from "react"
import { Inbox, NotebookPen } from "@/components/icons"
import { getViewer } from "@/core/auth"
import { actions as inbox } from "@/modules/inbox/actions"
import { ShortcutLink } from "./shortcut-link"

/**
 * The Today header's way to osbot's other two Mini App screens: the Inbox
 * (with how many items wait) and Quick note. Pages below Today, so Telegram's
 * back button brings the owner back here.
 */
export function TodayShortcuts() {
  return (
    <>
      <ShortcutLink href="/tg/inbox" label="Inbox" icon={<Inbox className="size-5" />}>
        <Suspense fallback={null}>
          <InboxBadge />
        </Suspense>
      </ShortcutLink>
      <ShortcutLink href="/tg/note" label="Quick note" icon={<NotebookPen className="size-5" />} />
    </>
  )
}

async function InboxBadge(): Promise<ReactNode> {
  if (!(await getViewer())) return null
  const waiting = await inbox.count.handler({})
  if (waiting <= 0) return null
  return (
    <span className="absolute top-1 right-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-primary px-1 text-[10px] leading-none font-semibold text-primary-foreground tabular-nums">
      {waiting > 99 ? "99+" : waiting}
      <span className="sr-only"> to sort</span>
    </span>
  )
}
