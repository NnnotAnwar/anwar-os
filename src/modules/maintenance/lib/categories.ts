// Categories: labels, Telegram emoji and the default "remind me N days before".
// Pure; client-safe. The icons live in components/bits.tsx.

import type { MaintenanceCategory } from "@/db/schema/maintenance"

export const categoryLabels: Record<MaintenanceCategory, string> = {
  car: "Car",
  home: "Home",
  health: "Health",
  money: "Money",
  admin: "Admin",
  other: "Other",
}

/** For Telegram cards and the brief. */
export const categoryEmoji: Record<MaintenanceCategory, string> = {
  car: "🚗",
  home: "🏠",
  health: "🩺",
  money: "💰",
  admin: "📋",
  other: "🔧",
}

/**
 * How many days ahead to remind, by default: insurance, STK or a tax return
 * need weeks (a notice period, an appointment); a filter or a battery a few days.
 */
export const defaultRemindDays: Record<MaintenanceCategory, number> = {
  car: 30,
  home: 7,
  health: 14,
  money: 30,
  admin: 30,
  other: 7,
}
