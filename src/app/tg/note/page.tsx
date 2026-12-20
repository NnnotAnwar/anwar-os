import { Suspense } from "react"
import { BackButton } from "@/components/telegram/back-button"
import { MiniAppFrame } from "@/components/telegram/mini-app-frame"
import { Skeleton } from "@/components/ui/skeleton"
import { requireMiniAppViewer } from "@/core/mini-app"
import { QuickNote } from "./_components/quick-note"

export const metadata = { title: "Quick note" }

/**
 * osbot's Quick note Mini App (startapp=note, or the note icon on Today): an
 * optional title and the text, saved as a private note through the notes
 * module; Telegram's MainButton saves.
 */
export default function QuickNoteMiniAppPage() {
  return (
    <div className="grid gap-3">
      <BackButton fallbackHref="/tg/today" label="Today" />
      <MiniAppFrame title="Quick note" fullAppHref="/app/notes" sections={[]}>
        <Suspense fallback={<ComposerSkeleton />}>
          <Composer />
        </Suspense>
      </MiniAppFrame>
    </div>
  )
}

async function Composer() {
  await requireMiniAppViewer("/tg/note")
  return <QuickNote />
}

function ComposerSkeleton() {
  return (
    <div className="grid gap-3" aria-hidden>
      <Skeleton className="h-11 rounded-lg" />
      <Skeleton className="h-60 rounded-xl" />
    </div>
  )
}
