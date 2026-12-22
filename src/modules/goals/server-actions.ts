"use server"

import { revalidatePath, updateTag } from "next/cache"
import { redirect } from "next/navigation"
import { z } from "zod"
import { runModuleAction } from "@/core/module-actions"
import { NOW_PUBLIC_TAG } from "@/modules/now/schema"
import { TaskInputError } from "@/modules/tasks/actions"
import { GONE } from "@/lib/item-gone"
import { actions, GoalGoneError, GoalInputError } from "./actions"
import {
  createGoalInput,
  goalIdInput,
  linkedGoalInput,
  linkGoalInput,
  logGoalProgressInput,
  reorderGoalsInput,
  setGoalOnNowInput,
  setGoalProgressInput,
  setGoalStatusInput,
  updateGoalInput,
  type Goal,
  type GoalOption,
  type GoalStatus,
} from "./schema"

export type GoalSaveResult = { ok: true; id: string; updatedAt: string } | { ok: false; error: string; gone?: boolean }
export type GoalResult = { ok: true; goal: Goal } | { ok: false; error: string }
export type GoalWriteResult = { ok: true } | { ok: false; error: string }

function firstIssue(error: { issues: { message: string }[] }) {
  return error.issues[0]?.message ?? "Check the goal and try again."
}

/**
 * Goals show on their own page, on Today and in the task and project editors;
 * the ones marked "Show on /now" also on the public /now page (its cache is
 * dropped on every change: cheap, and a progress step there should show).
 */
function changed() {
  updateTag(NOW_PUBLIC_TAG)
  revalidatePath("/app/goals")
  revalidatePath("/app/now")
  revalidatePath("/app")
}

/** The editor's autosave: creates on the first save (id null), then updates. */
export async function saveGoal(id: string | null, input: unknown): Promise<GoalSaveResult> {
  try {
    if (!id) {
      const parsed = createGoalInput.safeParse(input)
      if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
      const created = await actions.create.handler(parsed.data)
      changed()
      return { ok: true, ...created }
    }
    const parsed = updateGoalInput.safeParse({ ...(input as object), id })
    if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
    const { updatedAt } = await actions.update.handler(parsed.data)
    changed()
    return { ok: true, id, updatedAt }
  } catch (error) {
    if (error instanceof GoalGoneError) return GONE
    if (error instanceof GoalInputError) return { ok: false, error: error.message }
    return { ok: false, error: "Changes weren't saved. Check your connection; they retry on the next edit." }
  }
}

/** Quick add from the goals page: a title for the year on screen. */
export async function quickAddGoal(input: { title: string; year: number }): Promise<GoalSaveResult> {
  const parsed = createGoalInput.safeParse(input)
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
  try {
    const created = await actions.create.handler(parsed.data)
    changed()
    return { ok: true, ...created }
  } catch {
    return { ok: false, error: "The goal wasn't added. Check your connection and try again." }
  }
}

export async function setGoalProgress(input: { id: string; value: number }): Promise<GoalResult> {
  const parsed = setGoalProgressInput.safeParse(input)
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
  try {
    const goal = await actions.setProgress.handler(parsed.data)
    changed()
    return { ok: true, goal }
  } catch {
    return { ok: false, error: "Progress wasn't saved. Check your connection and try again." }
  }
}

export async function logGoalProgress(input: { id: string; by: number }): Promise<GoalResult> {
  const parsed = logGoalProgressInput.safeParse(input)
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
  try {
    const goal = await actions.logProgress.handler(parsed.data)
    changed()
    return { ok: true, goal }
  } catch {
    return { ok: false, error: "Progress wasn't saved. Check your connection and try again." }
  }
}

export async function setGoalStatus(input: { id: string; status: GoalStatus }): Promise<GoalWriteResult> {
  const parsed = setGoalStatusInput.safeParse(input)
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
  try {
    await actions.setStatus.handler(parsed.data)
    changed()
    return { ok: true }
  } catch {
    return { ok: false, error: "The status didn't change. Check your connection and try again." }
  }
}

/** The goal editor's and the Now page settings' "Show on /now" switch. Applies at once. */
export async function setGoalOnNow(input: { id: string; value: boolean }): Promise<{ ok: true } | { ok: false; error: string }> {
  const parsed = setGoalOnNowInput.safeParse(input)
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
  try {
    await actions.setShowOnNow.handler(parsed.data)
    changed()
    return { ok: true }
  } catch (error) {
    if (error instanceof GoalInputError) return { ok: false, error: error.message }
    return { ok: false, error: "That didn't change. Check your connection and try again." }
  }
}

export async function reorderGoals(input: { ids: string[] }): Promise<GoalWriteResult> {
  const parsed = reorderGoalsInput.safeParse(input)
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
  try {
    await actions.reorder.handler(parsed.data)
    changed()
    return { ok: true }
  } catch {
    return { ok: false, error: "The new order wasn't saved. Check your connection and try again." }
  }
}

/** Called when the Undo toast expires, so a mistaken delete costs nothing. */
export async function deleteGoal(input: { id: string }): Promise<GoalWriteResult> {
  const parsed = goalIdInput.safeParse(input)
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
  try {
    await actions.delete.handler(parsed.data)
    changed()
    return { ok: true }
  } catch {
    return { ok: false, error: "The goal wasn't deleted. Check your connection and try again." }
  }
}

/** From the detail page: delete and go back to the list (a failure stays put and says why). */
export async function deleteGoalAndReturn(input: { id: string }): Promise<GoalWriteResult> {
  const result = await deleteGoal(input)
  if (!result.ok) return result
  redirect("/app/goals")
}

/** For the task and project editors: what it can link to and what it's linked to now. */
export async function getGoalPicker(input: { taskId?: string; projectId?: string }): Promise<{
  options: GoalOption[]
  current: GoalOption | null
}> {
  const parsed = linkedGoalInput.safeParse(input)
  if (!parsed.success) return { options: [], current: null }
  const [options, current] = await Promise.all([actions.options.handler({}), actions.linkedGoal.handler(parsed.data)])
  return { options, current }
}

export async function linkToGoal(input: {
  goalId: string | null
  taskId?: string
  projectId?: string
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const parsed = linkGoalInput.safeParse(input)
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
  try {
    await actions.link.handler(parsed.data)
    changed()
    return { ok: true }
  } catch (error) {
    if (error instanceof GoalInputError) return { ok: false, error: error.message }
    return { ok: false, error: "The goal wasn't changed. Check your connection and try again." }
  }
}

const addTaskInput = z.object({
  goalId: z.uuid(),
  text: z.string().trim().min(1, "Write the task first — a few words are enough.").max(500),
})

/** From the goal page: a task in plain words ("Book the race tomorrow"), counted towards the goal. */
export async function addTaskToGoal(input: { goalId: string; text: string }): Promise<{ ok: true } | { ok: false; error: string }> {
  const parsed = addTaskInput.safeParse(input)
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
  try {
    const task = await runModuleAction<{ id: string }>("tasks", "quickAdd", { text: parsed.data.text })
    await actions.link.handler({ goalId: parsed.data.goalId, taskId: task.id })
    changed()
    revalidatePath("/app/tasks")
    return { ok: true }
  } catch (error) {
    if (error instanceof GoalInputError) return { ok: false, error: error.message }
    if (error instanceof TaskInputError) return { ok: false, error: error.message }
    return { ok: false, error: "The task wasn't added. Check your connection and try again." }
  }
}
