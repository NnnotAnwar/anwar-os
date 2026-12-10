"use server"

import { refresh } from "next/cache"
import { z } from "zod"
import { describeClaudeError } from "@/lib/claude"
import { actions, InboxInputError } from "./actions"
import { InboxSortError, proposeInboxSort, type SortRefusalCode } from "./ai-sort"
import type { SortProposal } from "./lib/ai-sort"
import { captureInput, inboxIdInput, processInput, updateInboxInput, type InboxItem, type ProcessResult } from "./schema"

export type Result<T = void> = { ok: true; value: T } | { ok: false; error: string }

async function run<S extends z.ZodType, T>(
  schema: S,
  input: unknown,
  fn: (data: z.output<S>) => Promise<T>,
  fallback: string,
  refreshAfter = true,
): Promise<Result<T>> {
  const parsed = schema.safeParse(input)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? fallback }
  try {
    const value = await fn(parsed.data)
    if (refreshAfter) refresh()
    return { ok: true, value }
  } catch (error) {
    if (error instanceof InboxInputError) return { ok: false, error: error.message }
    // Another module's validation (e.g. a title that's too long) explains itself.
    if (error && typeof error === "object" && "issues" in error) {
      const issues = (error as { issues: { message: string }[] }).issues
      if (issues[0]?.message) return { ok: false, error: issues[0].message }
    }
    console.error("inbox action failed", error)
    return { ok: false, error: fallback }
  }
}

/**
 * Capture anything into the signed-in viewer's inbox. The one entry point for
 * other features: the global capture sheet, the PWA share target, and later
 * the Telegram bot (through a route that signs in as the owner).
 */
export async function captureToInbox(input: { id?: string; text: string; url?: string | null; source?: InboxItem["source"] }): Promise<Result<InboxItem>> {
  return run(captureInput, input, (d) => actions.capture.handler(d), "That wasn't captured. Check your connection and try again.")
}

export async function processInboxItem(input: unknown): Promise<Result<ProcessResult>> {
  return run(processInput, input, (d) => actions.process.handler(d), "That item wasn't processed. Try again.")
}

export async function unprocessInboxItem(input: unknown) {
  return run(inboxIdInput, input, (d) => actions.unprocess.handler(d), "Undo didn't work. Try again.")
}

export async function updateInboxItem(input: unknown) {
  return run(updateInboxInput, input, (d) => actions.update.handler(d), "Changes weren't saved. Try again.")
}

export async function deleteInboxItem(input: unknown) {
  return run(inboxIdInput, input, (d) => actions.delete.handler(d), "The item wasn't deleted. Try again.")
}

// --- Sort with AI -------------------------------------------------------------

export type SortResult = { ok: true; value: SortProposal } | { ok: false; code: SortRefusalCode; error: string }

/** Asks Claude where the oldest unprocessed items should go. Files nothing. */
export async function suggestInboxSort(): Promise<SortResult> {
  try {
    return { ok: true, value: await proposeInboxSort() }
  } catch (error) {
    if (error instanceof InboxSortError) return { ok: false, code: error.code, error: error.message }
    console.error("inbox: sort with AI failed", error)
    return { ok: false, code: "failed", error: describeClaudeError(error) }
  }
}

const applyInput = z.object({ items: z.array(processInput).min(1).max(50) })
const undoInput = z.object({ ids: z.array(z.uuid()).min(1).max(50) })

export type AppliedItem = { id: string; ok: true; result: ProcessResult } | { id: string; ok: false; error: string }

/** Files the suggestions the owner accepted, one by one through `process`; one failure doesn't stop the rest. */
export async function applyInboxSort(input: unknown): Promise<Result<AppliedItem[]>> {
  const parsed = applyInput.safeParse(input)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Nothing was filed. Try again." }
  const applied: AppliedItem[] = []
  for (const item of parsed.data.items) {
    const one = await run(processInput, item, (d) => actions.process.handler(d), "That item wasn't filed. Try again.", false)
    applied.push(one.ok ? { id: item.id, ok: true, result: one.value } : { id: item.id, ok: false, error: one.error })
  }
  refresh()
  return { ok: true, value: applied }
}

/** Undo for a sort: every item back in the inbox, what it became deleted. */
export async function undoInboxSort(input: unknown) {
  return run(
    undoInput,
    input,
    async ({ ids }) => {
      for (const id of ids) await actions.unprocess.handler({ id })
    },
    "Undo didn't work. Put the items back from Processed.",
  )
}
