import { safeHref } from "@/lib/markdown"

// CV contact links: what the editor saves and what /cv makes clickable.

/**
 * A contact link as people type it: "linkedin.com/in/jana" gets https://,
 * "jana@example.com" gets mailto:. Anything else is left for the check below.
 * Without this the whole profile stopped saving until the link was retyped.
 */
export function contactUrl(value: string) {
  const v = value.trim()
  if (!v || /^[a-z][a-z0-9+.-]*:/i.test(v)) return v
  if (/^[^\s@/]+@[^\s@/]+\.[a-z]{2,}$/i.test(v)) return `mailto:${v}`
  if (/^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}([/?#]\S*)?$/i.test(v)) return `https://${v}`
  return v
}

/** The link a contact gets on /cv, or null to show it as plain text. */
export function contactHref(url: string | undefined): string | null {
  if (!url) return null
  // tel: is a link the editor accepts and the LaTeX import makes; safeHref (for markdown) drops it.
  if (/^tel:\+?[\d\s().-]+$/.test(url)) return url
  return safeHref(url)
}
