"use server"

import { refresh } from "next/cache"
import { actions } from "./actions"
import { placeInput, searchInput, type Place } from "./lib/places"

export type Result<T> = { ok: true; value: T } | { ok: false; error: string }

/** City search for the place picker. */
export async function findPlaces(query: string): Promise<Result<Place[]>> {
  const parsed = searchInput.safeParse({ query })
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Type a city" }
  try {
    return { ok: true, value: await actions.searchPlaces.handler(parsed.data) }
  } catch (error) {
    console.warn("weather: place search failed:", error instanceof Error ? error.message : error)
    return { ok: false, error: "Search is unavailable right now. Try again in a minute." }
  }
}

export async function choosePlace(input: unknown): Promise<Result<Place>> {
  const parsed = placeInput.safeParse(input)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Pick a place from the list" }
  try {
    const value = await actions.setPlace.handler(parsed.data)
    refresh()
    return { ok: true, value }
  } catch (error) {
    console.error("weather: saving the place failed", error)
    return { ok: false, error: "The place wasn't saved. Try again." }
  }
}

export async function resetPlace(): Promise<Result<Place>> {
  try {
    const value = await actions.resetPlace.handler({})
    refresh()
    return { ok: true, value }
  } catch (error) {
    console.error("weather: resetting the place failed", error)
    return { ok: false, error: "That didn't work. Try again." }
  }
}
