import { Suspense } from "react"
import Link from "next/link"
import { ArrowLeft } from "@/components/icons"
import { NAV_BACK, Page, Reveal } from "@/components/motion"
import { PageHeader } from "@/components/shell/page-header"
import { buttonVariants } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { requireViewer } from "@/core/auth"
import { cn } from "@/lib/utils"
import { actions } from "../actions"
import { NotesTrash } from "../components/notes-trash"

export default function NotesTrashPage() {
  return (
    <Page>
      <div className="mx-auto grid w-full max-w-3xl gap-6">
        <PageHeader
          title="Trash"
          actions={
            <Link
              href="/app/notes"
              transitionTypes={NAV_BACK}
              className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "text-muted-foreground")}
            >
              <ArrowLeft />
              Notes
            </Link>
          }
        />
        <Suspense fallback={<Skeleton className="h-40 rounded-xl" />}>
          <TrashBody />
        </Suspense>
      </div>
    </Page>
  )
}

async function TrashBody() {
  const [viewer, notes] = await Promise.all([requireViewer(), actions.trash.handler(undefined)])
  return (
    <Reveal>
      <NotesTrash notes={notes} locale={viewer.locale} now={new Date().toISOString()} />
    </Reveal>
  )
}
