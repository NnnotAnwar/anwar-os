"use server"

import { shiftellaHealth, type HealthAnswer } from "./shiftella-source"

/** Shiftella's health again, asked every minute while the page is on screen. Owner only (checked inside). */
export async function pollShiftellaHealth(): Promise<HealthAnswer> {
  return shiftellaHealth()
}
