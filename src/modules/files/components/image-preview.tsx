"use client"

import { useEffect, useRef, useState } from "react"
import { FileImage } from "@/components/icons"
import { cn } from "@/lib/utils"
import { isHeic } from "../lib/validation"

/**
 * An image preview that says so when the browser can't show it, instead of a
 * broken image: HEIC photos show in Safari (iPhone, Mac) but not in Chrome or
 * Firefox (Android, Windows). Key it by file so paging starts over.
 */
export function ImagePreview({ src, alt, mime, className }: { src: string; alt: string; mime: string; className?: string }) {
  const ref = useRef<HTMLImageElement>(null)
  const [failed, setFailed] = useState(false)

  // An image that failed before hydration never fires onError: check once.
  useEffect(() => {
    const img = ref.current
    if (img?.complete && img.naturalWidth === 0) setFailed(true)
  }, [])

  if (failed) {
    return (
      <div className="grid justify-items-center gap-2 p-8 text-center">
        <span className="flex size-12 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          <FileImage className="size-6" />
        </span>
        <p className="text-meta max-w-xs text-muted-foreground">
          {isHeic(mime)
            ? "This browser can't show HEIC photos. Download it, or open it in Safari on an iPhone or a Mac."
            : "This image can't be shown here. Download it to open it."}
        </p>
      </div>
    )
  }
  return (
    // A presigned redirect; next/image can't optimise private, short-lived URLs.
    // eslint-disable-next-line @next/next/no-img-element
    <img ref={ref} src={src} alt={alt} onError={() => setFailed(true)} className={cn(className)} />
  )
}
