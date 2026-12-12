import { normalizeUrl } from "@/modules/links/schema"

export type CaptureUrl = { ok: true; url: string } | { ok: false; error: string }

/**
 * The capture form's Link field, checked before saving: empty stays empty,
 * "example.com" gets its https:// (the inbox only takes http(s) addresses),
 * and anything that can't be a web address gets a message under the field.
 */
export function prepareCaptureUrl(raw: string): CaptureUrl {
  const text = raw.trim()
  if (!text) return { ok: true, url: "" }
  const url = normalizeUrl(text)
  return url ? { ok: true, url } : { ok: false, error: "That doesn't look like a web address, e.g. example.com" }
}
