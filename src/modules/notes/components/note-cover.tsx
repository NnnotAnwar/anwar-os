"use client"

import { useRef, useState } from "react"
import { toast } from "sonner"
import { ImageSquare } from "@/components/icons"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { fileImageUrl, uploadNoteImage } from "../lib/upload-image"
import { setNoteCover } from "../server-actions"

/**
 * A note's cover picture: uploaded into Files → Notes like the pictures in the
 * body, then linked to the note. Private like every file (the picture loads
 * through the session-checked /raw address). Saved at once, online only.
 */
export function useNoteCover(noteId: string | null, initial: string | null) {
  const [fileId, setFileId] = useState(initial)
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  async function save(next: string | null, before: string | null) {
    if (!noteId) return
    setFileId(next)
    const result = await setNoteCover({ id: noteId, fileId: next }).catch(() => null)
    if (!result?.ok) {
      setFileId(before)
      toast.error(result?.error ?? "The cover wasn't saved. Check your connection and try again.")
    }
  }

  async function upload(file: File) {
    setBusy(true)
    try {
      const { id } = await uploadNoteImage(file)
      await save(id, fileId)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "The picture couldn't be uploaded. Try again.")
    } finally {
      setBusy(false)
    }
  }

  const picker = (
    <input
      ref={input}
      type="file"
      accept="image/*"
      hidden
      onChange={(e) => {
        const file = e.target.files?.[0]
        e.target.value = ""
        if (file) void upload(file)
      }}
    />
  )

  return { fileId, busy, picker, pick: () => input.current?.click(), remove: () => save(null, fileId) }
}

export function NoteCover({
  fileId,
  busy,
  onChange,
  onRemove,
}: {
  fileId: string
  busy: boolean
  onChange: () => void
  onRemove: () => void
}) {
  return (
    <div className="group/cover relative h-36 overflow-hidden rounded-xl bg-muted sm:h-52">
      {/* eslint-disable-next-line @next/next/no-img-element -- a private Files picture behind a session-checked redirect */}
      <img src={fileImageUrl(fileId)} alt="" className={cn("size-full object-cover", busy && "opacity-60")} />
      <div className="absolute right-2 bottom-2 flex gap-1 transition-opacity pointer-fine:opacity-0 pointer-fine:group-hover/cover:opacity-100 pointer-fine:focus-within:opacity-100">
        <Button size="sm" variant="secondary" onClick={onChange} disabled={busy} className="backdrop-blur-md">
          {busy ? "Uploading…" : "Change cover"}
        </Button>
        <Button size="sm" variant="secondary" onClick={onRemove} disabled={busy} className="backdrop-blur-md">
          Remove
        </Button>
      </div>
    </div>
  )
}

/** The quiet "Add cover" button above the title. */
export function AddCoverButton({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  return (
    <Button variant="ghost" size="sm" onClick={onClick} disabled={busy} className="text-muted-foreground">
      <ImageSquare />
      {busy ? "Uploading…" : "Add cover"}
    </Button>
  )
}
