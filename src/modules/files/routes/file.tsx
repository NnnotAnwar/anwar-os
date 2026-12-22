import { cache, Suspense } from "react"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { z } from "zod"
import { Skeleton } from "@/components/ui/skeleton"
import { PageHeader } from "@/components/shell/page-header"
import { requireViewer } from "@/core/auth"
import { actions } from "../actions"
import { Breadcrumbs } from "../components/breadcrumbs"
import { FileDetails } from "../components/file-details"
import { FileTextStatus } from "../components/file-text-status"
import { ItemIcon } from "../components/file-type-icon"
import { ImagePreview } from "../components/image-preview"
import { rawHref } from "../lib/links"
import { storageConfigured } from "../lib/s3"
import { textKind } from "../lib/text-search"
import { formatBytes, previewKind } from "../lib/validation"
import { Page } from "@/components/motion"

const getFile = cache(async (id: string) => (z.uuid().safeParse(id).success ? actions.getFile.handler({ id }) : null))

export async function generateMetadata({ params }: PageProps<"/app/files/file/[id]">): Promise<Metadata> {
  const file = await getFile((await params).id)
  return { title: file?.name ?? "File not found" }
}

export default function FilePage({ params }: PageProps<"/app/files/file/[id]">) {
  return (
    <Page>
      <div className="mx-auto grid w-full max-w-6xl gap-4">
        <Suspense fallback={<FileSkeleton />}>
          <FileLoader params={params} />
        </Suspense>
      </div>
    </Page>
  )
}

async function FileLoader({ params }: Pick<PageProps<"/app/files/file/[id]">, "params">) {
  const { id } = await params
  const [viewer, file, text] = await Promise.all([
    requireViewer(),
    getFile(id),
    z.uuid().safeParse(id).success ? actions.fileText.handler({ id }) : null,
  ])
  if (!file) notFound()
  // Without storage the preview URL answers 503: say so instead of a broken image.
  const storageReady = storageConfigured()
  const kind = storageReady ? previewKind(file.mime) : null
  const added = new Intl.DateTimeFormat(viewer.locale === "en" ? "en-GB" : viewer.locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: viewer.timezone,
  }).format(new Date(file.createdAt))

  return (
    <>
      <Breadcrumbs path={file.path} current={file.name} />
      <PageHeader eyebrow="File" title={file.name} meta={`${formatBytes(file.size)} · added ${added}`} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section aria-label="Preview" className="glass grid min-h-64 place-items-center overflow-hidden rounded-xl p-2">
          {kind === "image" ? (
            <ImagePreview
              key={file.id}
              src={rawHref(file.id, "inline")}
              alt={file.description || file.name}
              mime={file.mime}
              className="max-h-[70svh] w-auto rounded-lg object-contain"
            />
          ) : kind === "pdf" ? (
            <iframe src={rawHref(file.id, "inline")} title={`Preview of ${file.name}`} className="h-[70svh] w-full rounded-lg bg-white" />
          ) : (
            <div className="grid justify-items-center gap-2 p-8 text-center">
              <ItemIcon item={file} className="size-12 [&_svg]:size-6" />
              <p className="text-meta text-muted-foreground">
                {storageReady
                  ? "No preview for this type. Download it to open."
                  : "File storage isn't configured, so this file can't be previewed or downloaded."}
              </p>
            </div>
          )}
        </section>
        <div className="grid content-start gap-4">
          {/* Next keeps this page alive when you leave it: start the form over
              when the file changed elsewhere (renamed in its folder), or Save
              would put the old name back. */}
          <FileDetails key={file.updatedAt} file={file} />
          <FileTextStatus fileId={file.id} initial={text} readable={textKind(file.mime) !== null} />
        </div>
      </div>
    </>
  )
}

function FileSkeleton() {
  return (
    <div className="grid gap-4" aria-hidden>
      <Skeleton className="h-4 w-48" />
      <Skeleton className="h-7 w-64" />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Skeleton className="h-96 rounded-xl" />
        <Skeleton className="h-72 rounded-xl" />
      </div>
    </div>
  )
}
