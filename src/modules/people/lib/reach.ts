// How to reach someone: labels and a link for each kind of contact (tel:,
// mailto:, t.me…). Pure (unit-tested in reach.test.ts); client-safe.

import type { ContactKind, ContactMethod } from "@/db/schema/people"

export const contactKindLabels: Record<ContactKind, string> = {
  phone: "Phone",
  telegram: "Telegram",
  whatsapp: "WhatsApp",
  email: "Email",
  instagram: "Instagram",
  linkedin: "LinkedIn",
  website: "Website",
  other: "Other",
}

/** What the value field asks for, per kind. */
export const contactPlaceholders: Record<ContactKind, string> = {
  phone: "+420 777 123 456",
  telegram: "@username",
  whatsapp: "+420 777 123 456",
  email: "name@example.com",
  instagram: "@username",
  linkedin: "linkedin.com/in/username",
  website: "example.com",
  other: "Anything: Signal, an address…",
}

/** For Telegram cards. */
export const contactEmoji: Record<ContactKind, string> = {
  phone: "📞",
  telegram: "✈️",
  whatsapp: "💬",
  email: "✉️",
  instagram: "📷",
  linkedin: "💼",
  website: "🌐",
  other: "📌",
}

const URL_LIKE = /^https?:\/\//i
const HOST_LIKE = /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i

/** "@anna", "anna", "t.me/anna", "https://instagram.com/anna/" → "anna". */
function handle(value: string, host?: RegExp) {
  let v = value.trim()
  if (host) v = v.replace(host, "")
  return v.replace(/^@/, "").replace(/[/?#].*$/, "")
}

const digits = (value: string) => value.replace(/[^\d+]/g, "")

/** A link that opens the contact (call, write, the profile), or null when there's nothing to open. */
export function contactHref(c: Pick<ContactMethod, "kind" | "value">): string | null {
  const value = c.value.trim()
  if (!value) return null
  switch (c.kind) {
    case "phone": {
      const number = digits(value)
      return number.replace(/\+/g, "").length >= 3 ? `tel:${number}` : null
    }
    case "whatsapp": {
      const number = digits(value).replace(/^\+/, "").replace(/\+/g, "")
      return number.length >= 6 ? `https://wa.me/${number}` : null
    }
    case "telegram": {
      if (/^\+?[\d\s()-]{6,}$/.test(value)) return `tel:${digits(value)}`
      const name = handle(value, /^(https?:\/\/)?(www\.)?(t|telegram)\.me\//i)
      return /^[a-z0-9_]{3,64}$/i.test(name) ? `https://t.me/${name}` : null
    }
    case "email":
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? `mailto:${value}` : null
    case "instagram": {
      const name = handle(value, /^(https?:\/\/)?(www\.)?instagram\.com\//i)
      return /^[a-z0-9_.]{1,30}$/i.test(name) ? `https://instagram.com/${name}` : null
    }
    case "linkedin":
      if (URL_LIKE.test(value)) return value
      if (/^(www\.)?linkedin\.com\//i.test(value)) return `https://${value}`
      return /^[a-z0-9-]{3,100}$/i.test(handle(value)) ? `https://www.linkedin.com/in/${handle(value)}` : null
    case "website":
    case "other":
      if (URL_LIKE.test(value)) return value
      return c.kind === "website" && HOST_LIKE.test(value) ? `https://${value}` : null
  }
}

/** True for links that leave the app (open in a new tab); tel: and mailto: open in place. */
export const isWebLink = (href: string) => URL_LIKE.test(href)
