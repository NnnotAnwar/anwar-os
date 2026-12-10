import { Suspense } from "react"
import { z } from "zod"
import { requireViewer } from "@/core/auth"
import { actions } from "../actions"
import { FreshEachVisit } from "../components/fresh-each-visit"
import { NoteEditor } from "../components/note-editor"
import { EditorSkeleton } from "./detail"
import { Page } from "@/components/motion"

export default function NewNotePage({ searchParams }: PageProps<"/app/notes/new">) {
  return (
    <Page>
      <Suspense fallback={<EditorSkeleton />}>
        <NewNote searchParams={searchParams} />
      </Suspense>
    </Page>
  )
}

/** `?parent=<id>`: a page made inside that one (ignored if it isn't the viewer's). */
async function NewNote({ searchParams }: Pick<PageProps<"/app/notes/new">, "searchParams">) {
  const { parent } = await searchParams
  const viewer = await requireViewer()
  const parentId = typeof parent === "string" && z.uuid().safeParse(parent).success ? parent : null
  const parentNote = parentId ? await actions.get.handler({ id: parentId }) : null
  const trail = parentNote
    ? [...(await actions.family.handler({ id: parentNote.id })).ancestors, { id: parentNote.id, title: parentNote.title, icon: parentNote.icon }]
    : undefined
  return (
    <FreshEachVisit>
      <NoteEditor key={parentNote?.id ?? "top"} mode="create" parentTrail={trail} timezone={viewer.timezone} locale={viewer.locale} />
    </FreshEachVisit>
  )
}
