// The deadlines of a tax year, computed for any year (never a hardcoded
// date). Pure; client-safe.
//
// The rules (checked 2026-12-22):
// - Own return (přiznání, DAP): "nejpozději do 3 měsíců po uplynutí
//   zdaňovacího období" (§ 136(1) daňového řádu, 280/2009 Sb.). The period
//   ends with 31 December, so the month-long period runs out on 1 April
//   (§ 33(2): it ends on the day with the same number as the day of the event).
//   Filed electronically (datová schránka, EPO, the online finanční úřad) after
//   the 3 months but within 4: 1 May (§ 136(2)(a)). Through a tax advisor
//   (power of attorney filed within the 3 months) or with a mandatory audit:
//   6 months, 1 July (§ 136(2)(b)).
// - The tax is payable on the last day for filing (§ 135(3) DŘ): pay by the
//   same day. Filing electronically by 1 April means paying by 1 April too.
// - "Připadne-li poslední den lhůty na sobotu, neděli nebo svátek, je posledním
//   dnem lhůty nejblíže následující pracovní den" (§ 33(4) DŘ). Holidays are
//   the Czech public holidays of law 245/2000 Sb. (tools/lib/czech-holidays).
//   1 May is itself a holiday, so the electronic deadline is never 1 May.
// - The employer's annual settlement (roční zúčtování): ask the (last) employer
//   by 15 February and sign the prohlášení by then (§ 38ch(1), § 38k(5) ZDP).
//   The Finanční správa moves it like the others: 15 Feb 2026 (a Sunday)
//   became 16 Feb 2026. The employer refunds an overpayment with the March
//   wage (§ 38ch(4)–(5)).
//
// Sources:
// - https://www.zakonyprolidi.cz/cs/2009-280 (§ 33, § 135, § 136; current
//   version from 1 Jan 2026)
// - https://www.zakonyprolidi.cz/cs/1992-586 (§ 38ch, § 38k)
// - https://financnisprava.gov.cz/cs/financni-sprava/media-a-verejnost/tiskove-zpravy-gfr/tiskove-zpravy-2026/dan-z-prijmu-za-rok-2025-tyden-do-konce-lhuty
//   (tax year 2025: 1 Apr 2026 paper, 4 May 2026 electronic, 1 Jul 2026 advisor)

import { addDays, holidayOn, isWorkingDay, weekday } from "@/modules/tools/lib/czech-holidays"

export type DeadlineId = "settlement" | "paper" | "electronic" | "advisor"

export type Deadline = {
  id: DeadlineId
  label: string
  /** The Czech term, shown in parentheses. */
  czech: string
  /** What has to happen by then. */
  what: string
  /** The day the law names, before any shift. */
  statutory: string
  /** The last day after § 33(4): the next working day when the statutory one isn't. */
  day: string
  /** Why it moved ("1 May 2027 is a Saturday and a public holiday (Labour Day)"), or null. */
  shiftedBecause: string | null
  source: string
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
const dayFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
/** "3 May 2027". */
export const formatDay = (day: string) => dayFormat.format(new Date(`${day}T00:00:00Z`))

/** The last day of a period ending on `day`: that day, or the next working day (§ 33(4) daňového řádu). */
export function lastWorkingDay(day: string): string {
  let d = day
  while (!isWorkingDay(d)) d = addDays(d, 1)
  return d
}

/** "a Saturday", "a public holiday (Labour Day)", "a Saturday and a public holiday (Labour Day)". */
function whyNotWorking(day: string) {
  const w = weekday(day)
  const holiday = holidayOn(day)
  const parts: string[] = []
  if (w === 0 || w === 6) parts.push(`a ${WEEKDAYS[w]}`)
  if (holiday) parts.push(`a public holiday (${holiday.short})`)
  return parts.join(" and ")
}

const SOURCE_DR = "https://www.zakonyprolidi.cz/cs/2009-280"
const SOURCE_ZDP = "https://www.zakonyprolidi.cz/cs/1992-586"

function deadline(id: DeadlineId, statutory: string, fields: Pick<Deadline, "label" | "czech" | "what" | "source">): Deadline {
  const day = lastWorkingDay(statutory)
  return { id, ...fields, statutory, day, shiftedBecause: day === statutory ? null : `${formatDay(statutory)} is ${whyNotWorking(statutory)}` }
}

/** The deadlines for income earned in `year` (all fall in the year after). */
export function deadlinesFor(year: number): Deadline[] {
  const next = year + 1
  return [
    deadline("settlement", `${next}-02-15`, {
      label: "Ask your employer for the annual settlement",
      czech: "žádost o roční zúčtování",
      what: "Ask your (last) employer in writing, sign the prohlášení for the year and hand in the Potvrzení from any earlier employer.",
      source: SOURCE_ZDP,
    }),
    deadline("paper", `${next}-04-01`, {
      label: "Own return on paper",
      czech: "daňové přiznání v listinné podobě",
      what: "File and pay. Also the deadline for an electronic return you want counted early, and for the advisor's power of attorney.",
      source: SOURCE_DR,
    }),
    deadline("electronic", `${next}-05-01`, {
      label: "Own return filed electronically",
      czech: "elektronicky: datová schránka, EPO, online finanční úřad",
      what: "File and pay.",
      source: SOURCE_DR,
    }),
    deadline("advisor", `${next}-07-01`, {
      label: "Own return through a tax advisor",
      czech: "přes daňového poradce",
      what: "The advisor files and you pay. Their power of attorney must reach the tax office by the paper deadline.",
      source: SOURCE_DR,
    }),
  ]
}

/** The deadline that counts for a filing method; for "undecided", from the path the answers point to. */
export function mainDeadlineId(filing: string, path: "file" | "settlement" | "unsure" | "incomplete"): DeadlineId {
  if (filing === "employer") return "settlement"
  if (filing === "paper" || filing === "electronic" || filing === "advisor") return filing
  return path === "settlement" ? "settlement" : "electronic"
}

/**
 * The tax year someone is most likely preparing on `today`: the year just
 * ended until the end of June (returns, settlements and advisor filings all
 * fall in January–July), the current year from July on.
 */
export function suggestedYear(today: string): number {
  const year = Number(today.slice(0, 4))
  return Number(today.slice(5, 7)) <= 6 ? year - 1 : year
}
