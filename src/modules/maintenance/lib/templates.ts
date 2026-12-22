// Starter templates: common Czech / EU car and home chores the owner can add
// in one tap. Suggestions only: nothing is created until the owner adds one.
// Pure; client-safe.
//
// The rules in the notes were checked in December 2026 against the law and
// official sites (zakonyprolidi.cz, financnisprava.gov.cz, portal.gov.cz,
// vzp.cz, hzscr.gov.cz). Where a date is personal (a policy anniversary, the
// last STK) the owner sets it: the template only says where to find it.

import type { MaintenanceCategory } from "@/db/schema/maintenance"
import type { Schedule } from "./schedule"

export type Template = {
  /** Stable: kept on the item (`template`), so the list can mark it as added. */
  id: string
  title: string
  category: MaintenanceCategory
  schedule: Schedule
  remindDays: number
  notes: string
  link: string
  /**
   * "fixed": the first due date follows from the schedule (a deadline), so it
   * is added in one tap. "next" / "last": the owner picks their date (the next
   * due date, or when it was last done), shown with `dateHint`.
   */
  date: "fixed" | "next" | "last"
  dateHint: string
}

export const templates: readonly Template[] = [
  {
    id: "cz-car-liability",
    title: "Povinné ručení (car liability insurance)",
    category: "car",
    schedule: { kind: "yearly", month: 1, day: 1 },
    remindDays: 45,
    notes:
      "Renews every year on the policy's anniversary. To switch insurer, your notice must reach the current one at least 6 weeks before the insurance period ends (§ 2807 občanský zákoník; zákon 30/2024 Sb.), so this reminds you 45 days ahead.",
    link: "",
    date: "next",
    dateHint: "The anniversary (end of the insurance period) on your policy.",
  },
  {
    id: "cz-car-comprehensive",
    title: "Havarijní pojištění (comprehensive car insurance)",
    category: "car",
    schedule: { kind: "yearly", month: 1, day: 1 },
    remindDays: 45,
    notes:
      "Usually an annual insurance period with the same 6-week notice to cancel at its end (§ 2807 občanský zákoník). Check your insurer's terms (VPP): some differ.",
    link: "",
    date: "next",
    dateHint: "The anniversary (end of the insurance period) on your policy.",
  },
  {
    id: "cz-stk",
    title: "STK (technical inspection)",
    category: "car",
    schedule: { kind: "interval", every: 2, unit: "year" },
    remindDays: 30,
    notes:
      "Passenger cars (M1): the first STK within 4 years of first registration, then every 2 years. The emissions check has the same interval and its protocol may be at most 30 days old at the STK, so both are usually one visit.",
    link: "https://portal.gov.cz/informace/pravidelna-technicka-prohlidka-silnicniho-vozidla-a-mereni-emisi-INF-426",
    date: "next",
    dateHint: "The date the current STK is valid until (on the protocol and the sticker).",
  },
  {
    id: "cz-emissions",
    title: "Měření emisí (emissions check)",
    category: "car",
    schedule: { kind: "interval", every: 2, unit: "year" },
    remindDays: 30,
    notes:
      "Same interval as the STK; the protocol must be at most 30 days old when you bring it to the STK. Add this only if you have it done separately. No emissions check for electric cars.",
    link: "https://portal.gov.cz/informace/pravidelna-technicka-prohlidka-silnicniho-vozidla-a-mereni-emisi-INF-426",
    date: "next",
    dateHint: "The date the current check is valid until.",
  },
  {
    id: "cz-vignette",
    title: "Dálniční známka (e-vignette)",
    category: "car",
    schedule: { kind: "yearly", month: 1, day: 1 },
    remindDays: 14,
    notes:
      "The annual e-vignette is not a season (no longer 1 Mar – 28 Feb): it is valid for one year (365 days) from the start date you pick, and you can buy it at most 30 days ahead. Buy the next one with your expiry's next day as its start, from the official site only.",
    link: "https://edalnice.cz",
    date: "next",
    dateHint: "The last day your current vignette is valid (in the purchase confirmation).",
  },
  {
    id: "home-boiler",
    title: "Boiler service",
    category: "home",
    schedule: { kind: "interval", every: 1, unit: "year" },
    remindDays: 14,
    notes:
      "Gas boiler in your own flat or house: a yearly service is recommended (and often needed for the warranty); the flue check (kontrola spalinové cesty) is required once a year, every 2 years for a condensing boiler (vyhláška 34/2016 Sb.). Solid-fuel boilers of 10–300 kW: a check by a qualified person at least every 3 years (zákon 201/2012 Sb.).",
    link: "",
    date: "last",
    dateHint: "When the boiler was last serviced.",
  },
  {
    id: "home-smoke-detector",
    title: "Smoke detector battery",
    category: "home",
    schedule: { kind: "interval", every: 1, unit: "year" },
    remindDays: 3,
    notes:
      "Test with the button about once a month; replace a 9 V battery about once a year or as soon as it chirps. Sealed 10-year detectors are replaced whole.",
    link: "",
    date: "last",
    dateHint: "When you last changed the battery.",
  },
  {
    id: "home-water-filter",
    title: "Replace water filter",
    category: "home",
    schedule: { kind: "interval", every: 3, unit: "month" },
    remindDays: 3,
    notes: "Check the cartridge's own interval: jug filters are often 4 weeks, under-sink ones 6–12 months.",
    link: "",
    date: "last",
    dateHint: "When you last changed the filter.",
  },
  {
    id: "cz-tax-return",
    title: "Tax return (daňové přiznání)",
    category: "money",
    schedule: { kind: "yearly", month: 5, day: 1 },
    remindDays: 30,
    notes:
      "Filed electronically: by 1 May. On paper: by 1 April. Through a tax advisor: by 1 July (with the power of attorney filed by 1 April). A deadline on a weekend or holiday moves to the next working day: the 2026 return is due 3 May 2027 electronically. Change the date to 1 April if you file on paper.",
    link: "https://financnisprava.gov.cz",
    date: "fixed",
    dateHint: "",
  },
  {
    // Offered by the Tax module when the employer settles the year (§ 38ch, § 38k ZDP).
    id: "cz-tax-settlement",
    title: "Ask for the annual tax settlement (roční zúčtování)",
    category: "money",
    schedule: { kind: "yearly", month: 2, day: 15 },
    remindDays: 21,
    notes:
      "Employees with one employer at a time and a signed prohlášení: ask your (last) employer in writing to settle last year's tax, sign the prohlášení for that year and hand in the Potvrzení from any earlier employer, all by 15 February (the next working day when it falls on a weekend). The refund comes with the March wage.",
    link: "https://financnisprava.gov.cz",
    date: "fixed",
    dateHint: "",
  },
  {
    id: "health-dentist",
    title: "Dentist check-up",
    category: "health",
    schedule: { kind: "interval", every: 1, unit: "year" },
    remindDays: 14,
    notes: "Public health insurance covers one preventive check-up a year for adults (two for children).",
    link: "",
    date: "last",
    dateHint: "When you last had a check-up.",
  },
]

export function templateById(id: string) {
  return templates.find((t) => t.id === id) ?? null
}
