// Inputs and shared types for the inbox. Client-safe.
import { z } from "zod"
import { inboxOutcomes, inboxSources, type InboxOutcome, type InboxSource } from "@/db/schema/inbox"
import { parseIsoDate, parseTime } from "@/modules/calendar/lib/zoned"

export { inboxOutcomes, inboxSources, type InboxOutcome, type InboxSource }

const webUrl = z
  .string()
  .trim()
  .max(2000, "That link is too long.")
  .refine((v) => /^https?:\/\//i.test(v), "Only web links (http or https) can be captured.")

export const captureInput = z
  .object({
    /** Optional id made by the client: capturing again with the same id returns the first item (offline retries). */
    id: z.uuid().optional(),
    text: z.string().max(10_000, "That's too long for the inbox — save it as a note instead.").default(""),
    url: webUrl.nullish(),
    source: z.enum(inboxSources).default("app"),
  })
  .refine((v) => v.text.trim().length > 0 || Boolean(v.url), "Write something or paste a link first.")

export const inboxIdInput = z.object({ id: z.uuid() })
export const updateInboxInput = z.object({ id: z.uuid(), text: z.string().max(10_000) })
/**
 * Details set outside the text (the "Sort with AI" review): a task's due date,
 * time, list and project; an event's day and start time. Others ignore them.
 */
export const processDetails = z.object({
  date: z
    .string()
    .refine((v) => parseIsoDate(v) !== null, "Pick a valid date.")
    .optional(),
  time: z
    .string()
    .refine((v) => parseTime(v) !== null, "Use a 24-hour time like 09:30.")
    .optional(),
  listId: z.uuid().optional(),
  projectId: z.uuid().optional(),
})
export type ProcessDetails = z.infer<typeof processDetails>

export const processInput = z.object({
  id: z.uuid(),
  as: z.enum(inboxOutcomes),
  /** The text as edited on the processing card, if it changed. */
  text: z.string().max(10_000).optional(),
  details: processDetails.optional(),
})
export const listInboxInput = z.object({
  processed: z.boolean().default(false),
  limit: z.number().int().min(1).max(500).default(200),
})

/** A Files item attached to an inbox item (an emailed PDF, photo or invite). */
export type InboxFile = { id: string; name: string; mime: string; size: number }

export type InboxItem = {
  id: string
  text: string
  url: string | null
  source: InboxSource
  processedAt: string | null
  processedAs: InboxOutcome | null
  processedRef: string | null
  createdAt: string
  files: InboxFile[]
}

/** How an item's origin is shown on its card ("" for the app itself). */
export const sourceLabels: Record<InboxSource, string> = {
  app: "",
  share: "via share",
  telegram: "via telegram",
  api: "via api",
  email: "📧 Email",
}

export type ProcessResult = { outcome: InboxOutcome; ref: string; href: string; title: string }

export const outcomeLabels: Record<InboxOutcome, string> = {
  task: "Task",
  note: "Note",
  link: "Link",
  idea: "Idea",
  event: "Event",
}

/** Where each outcome lives, for "Added to …" toasts. */
export const outcomeModules: Record<InboxOutcome, { module: string; name: string }> = {
  task: { module: "tasks", name: "Tasks" },
  note: { module: "notes", name: "Notes" },
  link: { module: "links", name: "Links" },
  idea: { module: "ideas", name: "Ideas" },
  event: { module: "calendar", name: "Calendar" },
}

export const CAPTURE_EVENT = "anwar:capture"
