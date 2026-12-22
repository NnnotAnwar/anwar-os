"use server"

import { updateTag } from "next/cache"
import { actions } from "./actions"
import type { ImportPlan } from "./lib/import-plan"
import {
  entryRefInput,
  importLatexInput,
  latexSourceInput,
  moveEntryInput,
  profileInput,
  PUBLIC_CV_TAG,
  reorderEntriesInput,
  saveEntryInput,
  type Cv,
  type EntryKind,
} from "./schema"
import { GONE, ItemGoneError } from "@/lib/item-gone"

// Each save drops the public CV cache so /cv shows the edit on the next load.
// The editor owns its state while open, so nothing here re-renders /app/cv.

export type CvSaveResult = { ok: true; id: string; updatedAt: string } | { ok: false; error: string; gone?: boolean }

function firstIssue(error: { issues: { message: string }[] }) {
  return error.issues[0]?.message ?? "Check the fields and try again."
}

const offline = "Changes weren't saved. Check your connection; they retry on the next edit."

export async function saveCvProfile(input: unknown): Promise<CvSaveResult> {
  const parsed = profileInput.safeParse(input)
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
  try {
    const { updatedAt } = await actions.saveProfile.handler(parsed.data)
    updateTag(PUBLIC_CV_TAG)
    return { ok: true, id: "profile", updatedAt }
  } catch {
    return { ok: false, error: offline }
  }
}

export async function saveCvEntry(kind: EntryKind, id: string | null, fields: unknown): Promise<CvSaveResult> {
  const parsed = saveEntryInput.safeParse({ kind, id, fields })
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
  try {
    const saved = await actions.saveEntry.handler(parsed.data)
    updateTag(PUBLIC_CV_TAG)
    return { ok: true, ...saved }
  } catch (error) {
    if (error instanceof ItemGoneError) return GONE
    return { ok: false, error: offline }
  }
}

export async function moveCvEntry(input: { kind: EntryKind; id: string; direction: "up" | "down" }) {
  const parsed = moveEntryInput.safeParse(input)
  if (!parsed.success) return
  await actions.moveEntry.handler(parsed.data)
  updateTag(PUBLIC_CV_TAG)
}

export async function reorderCvEntries(input: { kind: EntryKind; ids: string[] }): Promise<{ ok: boolean }> {
  const parsed = reorderEntriesInput.safeParse(input)
  if (!parsed.success) return { ok: false }
  try {
    await actions.reorderEntries.handler(parsed.data)
    updateTag(PUBLIC_CV_TAG)
    return { ok: true }
  } catch {
    return { ok: false }
  }
}

export async function deleteCvEntry(input: { kind: EntryKind; id: string }) {
  const parsed = entryRefInput.safeParse(input)
  if (!parsed.success) return
  await actions.deleteEntry.handler(parsed.data)
  updateTag(PUBLIC_CV_TAG)
}

export async function previewCvLatex(source: string): Promise<{ ok: true; plan: ImportPlan } | { ok: false; error: string }> {
  const parsed = latexSourceInput.safeParse({ source })
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
  try {
    return { ok: true, plan: await actions.previewLatexImport.handler(parsed.data) }
  } catch {
    return { ok: false, error: "Couldn't read your CV to compare. Check your connection and try again." }
  }
}

export type CvImportResult = { ok: true; created: number; profileFields: number; contacts: number; cv: Cv } | { ok: false; error: string }

export async function importCvLatex(input: unknown): Promise<CvImportResult> {
  const parsed = importLatexInput.safeParse(input)
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
  try {
    const result = await actions.importLatex.handler(parsed.data)
    updateTag(PUBLIC_CV_TAG)
    return { ok: true, ...result }
  } catch {
    return { ok: false, error: "Nothing was imported. Check your connection and try again." }
  }
}
