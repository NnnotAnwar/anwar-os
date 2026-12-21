import { z } from "zod"
import { NOW_INTRO_MAX, NOW_LOCATION_MAX } from "@/db/schema/now"
import type { GoalProgress } from "@/modules/goals/schema"

export { NOW_INTRO_MAX, NOW_LOCATION_MAX }

/**
 * Cache tag for the /now page's own reads (settings, goals, habits, books and
 * films). Dropped by the owner's edits of the settings and of any goal, and by
 * changes to a book or film that is (or was) in progress; the page's projects
 * and notes come from their modules' cached reads, which have their own tags.
 */
export const NOW_PUBLIC_TAG = "now:public"

export const nowSettingsInput = z.object({
  intro: z.string().trim().max(NOW_INTRO_MAX, `Keep the intro under ${NOW_INTRO_MAX} characters.`),
  location: z.string().trim().max(NOW_LOCATION_MAX, `Keep the place under ${NOW_LOCATION_MAX} characters.`),
  showGoals: z.boolean(),
  showProjects: z.boolean(),
  showWriting: z.boolean(),
  showHabits: z.boolean(),
  /** "Reading now" / "Watching now". Optional for callers that predate it (MCP): on. */
  showMedia: z.boolean().default(true),
})
export type NowSettingsInput = z.infer<typeof nowSettingsInput>

/** `updatedAt` is null until the owner saves the settings once. */
export type NowSettings = NowSettingsInput & { updatedAt: string | null }

/** What /now shows before the owner has touched anything: everything but habits. */
export const defaultNowSettings: NowSettings = {
  intro: "",
  location: "",
  showGoals: true,
  showProjects: true,
  showWriting: true,
  showHabits: false,
  showMedia: true,
  updatedAt: null,
}

/** One goal as the public page gets it from app.now_goals(): no "why", no task titles. */
export type NowGoal = {
  id: string
  title: string
  status: "active" | "done"
  progress: GoalProgress
  updatedAt: string
}

/** The habits line, an aggregate only (app.now_habits()). */
export type NowHabits = { habits: number; daily: number; longestStreak: number }

/** A book, film or series in progress as the public page gets it from app.now_media(): nothing private. */
export type NowMedia = {
  id: string
  kind: "book" | "film" | "series"
  title: string
  creator: string
  coverUrl: string
  updatedAt: string
}
