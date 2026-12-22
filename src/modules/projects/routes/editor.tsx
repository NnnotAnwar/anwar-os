import { FreshEachVisit } from "@/components/fresh-each-visit"
import { cache, Suspense } from "react"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { z } from "zod"
import { Skeleton } from "@/components/ui/skeleton"
import { requireViewer } from "@/core/auth"
import { actions } from "../actions"
import { ProjectEditor } from "../components/project-editor"
import { Page } from "@/components/motion"

const getProject = cache(async (id: string) =>
  z.uuid().safeParse(id).success ? actions.get.handler({ id }) : null,
)

export async function generateMetadata({ params }: PageProps<"/app/projects/[id]">): Promise<Metadata> {
  const project = await getProject((await params).id)
  return { title: project?.title ?? "Project not found" }
}

export default function ProjectDetailPage({ params }: PageProps<"/app/projects/[id]">) {
  return (
    <Page>
      <Suspense fallback={<EditorSkeleton />}>
        <Loader params={params} />
      </Suspense>
    </Page>
  )
}

async function Loader({ params }: Pick<PageProps<"/app/projects/[id]">, "params">) {
  const { id } = await params
  const [viewer, project] = await Promise.all([requireViewer(), getProject(id)])
  if (!project) notFound()
  // Each link visit starts from the saved item: Next keeps a left page alive,
  // so a change made elsewhere (the list, a bot) would show stale and the next
  // autosave would write the old values back.
  return (
    <FreshEachVisit>
      <ProjectEditor key={project.id} project={project} timezone={viewer.timezone} locale={viewer.locale} />
    </FreshEachVisit>
  )
}

export function NewProjectPage() {
  return (
    <Page>
      <FreshEachVisit>
        <Suspense fallback={<EditorSkeleton />}>
          <NewProject />
        </Suspense>
      </FreshEachVisit>
    </Page>
  )
}

async function NewProject() {
  const viewer = await requireViewer()
  return <ProjectEditor project={null} timezone={viewer.timezone} locale={viewer.locale} />
}

function EditorSkeleton() {
  return (
    <div className="mx-auto grid w-full max-w-5xl gap-4" aria-hidden>
      <Skeleton className="h-8 w-40" />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Skeleton className="h-96 rounded-xl" />
        <Skeleton className="h-96 rounded-xl" />
      </div>
    </div>
  )
}
