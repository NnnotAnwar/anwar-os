// The compact JSON the Worker posts to anwar.os (src/modules/inbox/email.ts,
// inboundEmailInput, checks the same shape). The plain-text body goes as is;
// the HTML body only when there is no plain text (anwar.os turns it into
// text, it is never shown as HTML). Attachments go base64-encoded; anwar.os
// decides which to keep.

import type { Email } from "postal-mime"
import type { AuthVerdict } from "./auth"

/** Bigger messages are refused before they are read. */
export const MAX_EMAIL_BYTES = 10 * 1024 * 1024
const MAX_TEXT_CHARS = 1_000_000
const MAX_HTML_CHARS = 2_000_000
const MAX_ATTACHMENTS = 50

export type Payload = {
  v: 1
  to: string
  from: { name: string; address: string }
  auth: { dmarc: string | null; dkimAligned: boolean }
  size: number
  subject: string
  messageId: string | null
  text: string | null
  html: string | null
  attachments: { filename: string | null; mimeType: string; related: boolean; content: string }[]
}

function base64(content: ArrayBuffer | Uint8Array | string): string {
  if (typeof content === "string") return content
  const bytes = content instanceof Uint8Array ? content : new Uint8Array(content)
  let binary = ""
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

export function buildPayload(
  email: Email,
  envelope: { to: string; size: number },
  from: { name: string; address: string },
  auth: AuthVerdict,
): Payload {
  const text = email.text?.trim() ? email.text.slice(0, MAX_TEXT_CHARS) : null
  return {
    v: 1,
    to: envelope.to.slice(0, 320),
    from: { name: from.name.slice(0, 500), address: from.address.slice(0, 320) },
    auth: { dmarc: auth.dmarc, dkimAligned: auth.dkimAligned },
    size: envelope.size,
    subject: (email.subject ?? "").slice(0, 5000),
    messageId: email.messageId?.slice(0, 1000) || null,
    text,
    html: text ? null : (email.html?.slice(0, MAX_HTML_CHARS) ?? null),
    attachments: email.attachments.slice(0, MAX_ATTACHMENTS).map((a) => ({
      filename: a.filename?.slice(0, 1000) ?? null,
      mimeType: a.mimeType.slice(0, 255),
      related: Boolean(a.related),
      content: base64(a.content),
    })),
  }
}
