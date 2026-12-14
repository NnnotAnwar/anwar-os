import { ogContentType, ogImage, ogSize } from "@/lib/og"

export const alt = "Small calculators by Anwar"
export const size = ogSize
export const contentType = ogContentType

export default function Image() {
  return ogImage({
    eyebrow: "Tools",
    title: "Small tools that run in your browser",
    subtitle: "Calculators, converters and generators. Nothing you enter leaves the page.",
  })
}
