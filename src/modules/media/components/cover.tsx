"use client"

import { useEffect, useRef, useState } from "react"
import { BookOpen, FilmSlate, Television } from "@/components/icons"
import { cn } from "@/lib/utils"
import type { MediaKind } from "../schema"

const icons = { book: BookOpen, film: FilmSlate, series: Television } as const

/**
 * A book cover or poster at 2:3, or a tinted tile with the kind's icon when
 * there's none or it fails to load. Size it with a width class.
 */
export function Cover({ src, kind, className }: { src: string; kind: MediaKind; className?: string }) {
  const [failed, setFailed] = useState<string | null>(null)
  const img = useRef<HTMLImageElement>(null)

  // An image that failed before hydration never fires onError for React.
  useEffect(() => {
    const el = img.current
    if (el && el.complete && el.naturalWidth === 0) setFailed(src)
  }, [src])

  const frame = cn("block aspect-[2/3] shrink-0 overflow-hidden rounded-md border border-hairline bg-track", className)
  if (!src || failed === src) {
    const Icon = icons[kind]
    return (
      <span aria-hidden className={cn(frame, "flex items-center justify-center text-text-accent")}>
        <Icon className="size-1/3 min-h-4 min-w-4" />
      </span>
    )
  }
  return (
    <span className={frame}>
      {/* Covers come from Open Library, TVmaze or anywhere the owner pasted:
          next/image would need every host allow-listed (img-src allows any
          https). No referrer, so those sites don't learn where they're shown. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        ref={img}
        src={src}
        alt=""
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailed(src)}
        className="size-full object-cover"
      />
    </span>
  )
}
