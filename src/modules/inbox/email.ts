import "server-only"
import { createHash, randomUUID } from "node:crypto"
import { and, eq, isNull } from "drizzle-orm"
import { z } from "zod"
import { asViewer, type Viewer } from "@/core/auth"
import { InternalApiError } from "@/core/internal-api"
import { runModuleAction } from "@/core/module-actions"
import { filesFiles, filesFolders, inboxFiles, inboxItems } from "@/db/schema"
import { buildStorageKey } from "@/modules/files/lib/keys"
import { putObject, removeObjects, storageConfigured } from "@/modules/files/lib/s3"
import { addTextRow } from "@/modules/files/text-actions"
import { queueFileText } from "@/modules/files/text-index"
import {
  checkAttachment,
  cleanSubject,
  composeEmailItem,
  inviteLine,
  MAX_EMAIL_ATTACHMENTS,
  MAX_EMAIL_BYTES,
  parseSenderList,
  plusTag,
  senderAllowed,
} from "./lib/email"

// Email → Inbox, the server side. The Cloudflare Email Worker
// (infra/cloudflare/email-inbox) receives mail sent to inbox@<domain>, checks
// the sender and Cloudflare's SPF/DKIM/DMARC verdict, parses it and posts it
// here, signed (/api/inbound/email, ./email-api.ts). Everything the Worker
// decided is checked again: the sender against the allow-list, the DMARC
// verdict, the size. Then:
//
//   - the item: the subject as the first line, the plain-text body (HTML only
//     as text), quoted history and signatures left out, the one link of a
//     "look at this" email as its link (lib/email.ts);
//   - attachments (PDFs, photos, .ics invites; at most 10, each type checked
//     against the file's first bytes) go to Files → Inbox → Email through the
//     Files module's own storage (the same object keys and rows an upload
//     makes) and are linked from the item;
//   - an invite with one event puts "Title 2026-12-23 14:00-15:00" first, so
//     the inbox's Event button files it;
//   - inbox+task@ / inbox+note@ / inbox+idea@ file it straight away.
//
// The same Message-ID lands once (the Worker retries on errors). Nothing of
// the message is logged: one line with a count, or the refusal reason.

const base64 = z.string().regex(/^[A-Za-z0-9+/]*={0,2}$/, "must be base64")

export const inboundEmailInput = z.object({
  v: z.literal(1),
  /** Envelope recipient, e.g. inbox+task@anwar-os.com. */
  to: z.string().max(320),
  /** The message's From header. */
  from: z.object({ name: z.string().max(500).default(""), address: z.string().max(320) }),
  /** Cloudflare's verdict, read by the Worker from its own Authentication-Results field. */
  auth: z.object({
    dmarc: z.string().max(40).nullable(),
    /** A passing DKIM signature of the From domain (DMARC alignment without a DMARC record). */
    dkimAligned: z.boolean(),
  }),
  /** The raw message's size in bytes, as Cloudflare reported it. */
  size: z.number().int().min(0),
  subject: z.string().max(5000).default(""),
  messageId: z.string().max(1000).nullable().default(null),
  text: z.string().max(2_000_000).nullable().default(null),
  html: z.string().max(4_000_000).nullable().default(null),
  attachments: z
    .array(
      z.object({
        filename: z.string().max(1000).nullable(),
        mimeType: z.string().max(255),
        /** Referenced from the HTML (a logo in a signature): not kept. */
        related: z.boolean().default(false),
        content: base64.max(Math.ceil((MAX_EMAIL_BYTES * 4) / 3) + 4),
      }),
    )
    .max(100)
    .default([]),
})
export type InboundEmail = z.infer<typeof inboundEmailInput>

export type ReceivedEmail = { id: string; duplicate: boolean; attachments: number; filedAs: "task" | "note" | "idea" | null }

export const INBOX_FOLDER = "Inbox"
export const EMAIL_FOLDER = "Email"

/** The addresses mail is accepted from: INBOUND_EMAIL_ALLOWED_SENDERS, else the owner's account email. */
export function allowedSenders(owner: Pick<Viewer, "email">): string[] {
  const listed = parseSenderList(process.env.INBOUND_EMAIL_ALLOWED_SENDERS)
  return listed.length ? listed : parseSenderList(owner.email)
}

/** A stable item id per owner and Message-ID (a version-8 UUID), so a retried delivery lands once. */
export function emailItemId(ownerId: string, messageId: string | null): string {
  const id = messageId?.trim().toLowerCase()
  if (!id) return randomUUID()
  const b = createHash("sha256").update(`inbox-email\n${ownerId}\n${id}`).digest().subarray(0, 16)
  b[6] = (b[6]! & 0x0f) | 0x80
  b[8] = (b[8]! & 0x3f) | 0x80
  const hex = b.toString("hex")
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function refuse(status: number, code: string, message: string): never {
  console.warn(`inbound email: refused (${code})`)
  throw new InternalApiError(status, code, message)
}

/** A folder by name under `parentId`, created on first use (sibling names are unique). */
async function ensureFolder(name: string, parentId: string | null): Promise<string> {
  return asViewer(async (tx) => {
    const where = and(parentId ? eq(filesFolders.parentId, parentId) : isNull(filesFolders.parentId), eq(filesFolders.name, name))
    const [found] = await tx.select({ id: filesFolders.id }).from(filesFolders).where(where)
    if (found) return found.id
    await tx.insert(filesFolders).values({ name, parentId }).onConflictDoNothing()
    const [made] = await tx.select({ id: filesFolders.id }).from(filesFolders).where(where)
    return made!.id
  })
}

type Kept = { name: string; mime: string; bytes: Uint8Array }

export async function receiveEmail(owner: Viewer, email: InboundEmail): Promise<ReceivedEmail> {
  if (!senderAllowed(email.from.address, allowedSenders(owner))) {
    refuse(403, "sender_not_allowed", "Mail is only accepted from the owner's own addresses.")
  }
  if (email.auth.dmarc?.toLowerCase() !== "pass" && !email.auth.dkimAligned) {
    refuse(403, "not_authenticated", "The sender's domain didn't vouch for this message (DMARC / DKIM).")
  }
  if (email.size > MAX_EMAIL_BYTES) refuse(413, "too_large", "Emails over 10 MB aren't accepted.")

  const id = emailItemId(owner.id, email.messageId)
  const [existing] = await asViewer((tx) => tx.select({ id: inboxItems.id }).from(inboxItems).where(eq(inboxItems.id, id)))
  if (existing) return { id, duplicate: true, attachments: 0, filedAs: null }

  // Attachments: what is kept, and a line for each one that isn't.
  const kept: Kept[] = []
  const notes: string[] = []
  let total = 0
  let invite: string | null = null
  for (const a of email.attachments) {
    const bytes = new Uint8Array(Buffer.from(a.content, "base64"))
    total += bytes.byteLength
    if (total > MAX_EMAIL_BYTES) refuse(413, "too_large", "Emails over 10 MB aren't accepted.")
    const verdict = checkAttachment(a.filename, a.mimeType, bytes)
    const label = (a.filename ?? "").trim().slice(0, 120) || "an attachment"
    if (a.related && verdict.ok && verdict.mime.startsWith("image/")) continue
    if (!verdict.ok) {
      if (verdict.reason === "type") notes.push(`📎 Not saved: ${label} (only PDFs, photos and calendar invites are kept)`)
      continue
    }
    if (kept.length >= MAX_EMAIL_ATTACHMENTS) {
      notes.push(`📎 Not saved: ${label} (more than ${MAX_EMAIL_ATTACHMENTS} attachments)`)
      continue
    }
    if (verdict.mime === "text/calendar" && invite === null) {
      invite = inviteLine(new TextDecoder().decode(bytes), owner.timezone)
    }
    kept.push({ name: verdict.name, mime: verdict.mime, bytes })
  }
  const storage = storageConfigured()
  if (kept.length && !storage) {
    notes.push(`📎 ${kept.length === 1 ? "1 attachment wasn't" : `${kept.length} attachments weren't`} saved: file storage is off.`)
  }

  const { text, url } = composeEmailItem({ subject: email.subject, text: email.text, html: email.html }, { invite, notes })
  const files = storage ? kept : []

  // Objects first, then every row in one transaction; a failure removes the objects again.
  const folderId = files.length ? await ensureFolder(EMAIL_FOLDER, await ensureFolder(INBOX_FOLDER, null)) : null
  const subject = cleanSubject(email.subject).slice(0, 200)
  const stored = files.map((f) => ({ ...f, key: buildStorageKey(owner.id, randomUUID()) }))
  let inserted = false
  try {
    for (const f of stored) await putObject(f.key, f.bytes, f.mime)
    inserted = await asViewer(async (tx) => {
      const rows = await tx
        .insert(inboxItems)
        .values({ id, text, url, source: "email" })
        .onConflictDoNothing()
        .returning({ id: inboxItems.id })
      if (!rows.length) return false
      for (const f of stored) {
        const [file] = await tx
          .insert(filesFiles)
          .values({
            name: f.name,
            sizeBytes: f.bytes.byteLength,
            mime: f.mime,
            storageKey: f.key,
            folderId,
            tags: ["email"],
            description: subject ? `Attached to the email “${subject}”.` : "Attached to an email.",
          })
          .returning({ id: filesFiles.id })
        // Read in the background like an upload's, so search finds it by its text.
        await addTextRow(tx, file!.id, f.mime)
        await tx.insert(inboxFiles).values({ itemId: id, fileId: file!.id })
      }
      return true
    })
  } catch (error) {
    if (stored.length) await removeObjects(stored.map((f) => f.key)).catch(() => undefined)
    throw error
  }
  // Delivered twice at the same moment: the other request stored it.
  if (!inserted) {
    if (stored.length) await removeObjects(stored.map((f) => f.key)).catch(() => undefined)
    return { id, duplicate: true, attachments: 0, filedAs: null }
  }

  // After the commit, so the indexer sees the new rows.
  if (stored.length) queueFileText()

  let filedAs = plusTag(email.to)
  if (filedAs) {
    // If filing fails (say the module is off), the item just stays in the inbox.
    await runModuleAction("inbox", "process", { id, as: filedAs }).catch(() => (filedAs = null))
  }
  console.info(`inbound email: stored (${stored.length} attachment${stored.length === 1 ? "" : "s"}${filedAs ? `, filed as ${filedAs}` : ""})`)
  return { id, duplicate: false, attachments: stored.length, filedAs }
}
