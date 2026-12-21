"use server"

import { refresh, revalidatePath } from "next/cache"
import { z } from "zod"
import { FilesError } from "@/modules/files/actions"
import { StorageNotConfiguredError } from "@/modules/files/lib/s3"
import { PeopleInputError } from "@/modules/people/actions"
import { actions, LoanInputError } from "./actions"
import { confirmPhoto, NotPhotoError, preparePhoto } from "./photos"
import { closeInput, createLoanInput, loanIdInput, logInBudgetInput, snoozeInput, updateLoanInput, type LoanDetail } from "./schema"

export type Result<T = void> = { ok: true; value: T } | { ok: false; error: string }

/**
 * Validates with zod, runs the action, and turns failures into a message the
 * UI can show. LoanInputError / FilesError messages are written for people;
 * anything else is logged and replaced with `fallback`.
 */
async function run<S extends z.ZodType, T>(
  schema: S,
  input: unknown,
  fn: (data: z.output<S>) => Promise<T>,
  fallback: string,
  { refreshPage = true } = {},
): Promise<Result<T>> {
  const parsed = schema.safeParse(input)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? fallback }
  try {
    const value = await fn(parsed.data)
    if (refreshPage) {
      revalidatePath("/app/loans")
      revalidatePath("/app/people")
      refresh()
    }
    return { ok: true, value }
  } catch (error) {
    if (
      error instanceof LoanInputError ||
      error instanceof PeopleInputError ||
      error instanceof FilesError ||
      error instanceof StorageNotConfiguredError ||
      error instanceof NotPhotoError
    ) {
      return { ok: false, error: error.message }
    }
    console.error("loans action failed", error)
    return { ok: false, error: fallback }
  }
}

export async function createLoan(input: unknown): Promise<Result<LoanDetail>> {
  return run(createLoanInput, input, (d) => actions.create.handler(d), "It wasn't saved. Try again.")
}

export async function updateLoan(input: unknown): Promise<Result<LoanDetail>> {
  return run(updateLoanInput, input, (d) => actions.update.handler(d), "Changes weren't saved. Try again.")
}

export async function markReturned(input: unknown): Promise<Result<LoanDetail>> {
  return run(closeInput, input, (d) => actions.returned.handler(d), "It wasn't marked returned. Try again.")
}

export async function writeOff(input: unknown): Promise<Result<LoanDetail>> {
  return run(closeInput, input, (d) => actions.writeOff.handler(d), "It wasn't written off. Try again.")
}

export async function reopenLoan(input: unknown): Promise<Result<LoanDetail>> {
  return run(loanIdInput, input, (d) => actions.reopen.handler(d), "It wasn't put back. Try again.")
}

export async function snoozeLoan(input: unknown): Promise<Result<LoanDetail>> {
  return run(snoozeInput, input, (d) => actions.snooze.handler(d), "The reminder wasn't moved. Try again.")
}

export async function addLoanPerson(input: unknown): Promise<Result<LoanDetail>> {
  return run(loanIdInput, input, (d) => actions.addPerson.handler(d), "They weren't added to People. Try again.")
}

export async function logLoanInBudget(input: unknown): Promise<Result<{ id: string; href: string }>> {
  return run(logInBudgetInput, input, (d) => actions.logInBudget.handler(d), "It wasn't logged in Budget. Try again.")
}

/** Called once the Undo window is over (removeWithUndo). */
export async function deleteLoan(input: unknown) {
  return run(loanIdInput, input, (d) => actions.delete.handler(d), "It wasn't deleted. Try again.")
}

const photoInput = z.object({ name: z.string().min(1).max(1000), size: z.number().int().min(0), type: z.string().max(200) })
const confirmPhotoInput = z.object({ key: z.string().min(1).max(200), name: z.string().min(1).max(1000), folderId: z.uuid() })

/** Step 1 of a photo upload: a presigned PUT into Files → Lent & borrowed. */
export async function preparePhotoUpload(input: unknown) {
  return run(photoInput, input, (d) => preparePhoto(d), "The upload couldn't start. Try again.", { refreshPage: false })
}

/** Step 3: records the uploaded photo; the form uses it when saved. */
export async function confirmPhotoUpload(input: unknown): Promise<Result<{ id: string }>> {
  return run(confirmPhotoInput, input, (d) => confirmPhoto(d), "The photo uploaded but wasn't saved. Try again.", { refreshPage: false })
}
