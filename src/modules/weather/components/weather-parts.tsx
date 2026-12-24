import { Umbrella } from "@phosphor-icons/react/ssr"
import { cn } from "@/lib/utils"
import { degrees, spellLine, type Spell, type WeatherToday } from "../lib/forecast"
import { ConditionIcon } from "./condition-icon"

// The pieces Today's widget and the Weather page share. Server Components.

/** "Fri" for a "YYYY-MM-DD" (the date as written, no zone shift). */
export function weekday(date: string, locale: string) {
  return new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`))
}

/** Now: the sky, the temperature, feels-like, and today's high/low. */
export function NowBlock({ w, place, size = "md" }: { w: WeatherToday; place: string; size?: "md" | "lg" }) {
  return (
    <div className="flex items-center gap-3">
      <ConditionIcon icon={w.now.condition.icon} label={w.now.condition.label} className={size === "lg" ? "size-14" : "size-11"} />
      <div className="grid min-w-0 gap-0.5">
        <p className="flex items-baseline gap-2">
          <span className={cn("font-display font-bold tracking-[-0.03em] tabular-nums", size === "lg" ? "text-4xl" : "text-3xl")}>
            {degrees(w.now.temp)}
          </span>
          <span className="text-meta truncate text-muted-foreground">
            {w.now.condition.label}
            {Math.round(w.now.feels) !== Math.round(w.now.temp) && <> · feels {degrees(w.now.feels)}</>}
          </span>
        </p>
        <p className="text-meta truncate text-muted-foreground tabular-nums">
          <span className="text-foreground">H {degrees(w.today.high)}</span> · L {degrees(w.today.low)} · {place}
        </p>
      </div>
    </div>
  )
}

/** "Rain from 15:00, take an umbrella", on a tinted line; nothing on a dry day. */
export function SpellNote({ spell }: { spell: Spell | null }) {
  if (!spell) return null
  return (
    <p className="text-meta flex items-center gap-2 rounded-lg bg-sky-500/10 px-3 py-2 text-sky-800 dark:bg-sky-400/10 dark:text-sky-200">
      <Umbrella weight="duotone" className="size-4 shrink-0" aria-hidden />
      {spellLine(spell)}
    </p>
  )
}

/** The next days: weekday, sky, high/low, and the chance of rain when it's worth saying. */
export function NextDays({ days, locale }: { days: WeatherToday["next"]; locale: string }) {
  if (!days.length) return null
  return (
    <ol className="motion-list grid grid-cols-4 gap-1.5" aria-label="Next days">
      {days.map((d) => (
        <li key={d.date} className="grid justify-items-center gap-1 rounded-lg bg-track/60 px-1 py-2 text-center">
          <span className="text-caption text-muted-foreground">{weekday(d.date, locale)}</span>
          <ConditionIcon icon={d.condition.icon} label={d.condition.label} className="size-6" />
          <span className="text-small tabular-nums">
            {degrees(d.high)} <span className="text-muted-foreground">{degrees(d.low)}</span>
          </span>
          {(d.chance ?? 0) >= 30 && <span className="text-caption text-sky-700 tabular-nums dark:text-sky-300">{d.chance}%</span>}
        </li>
      ))}
    </ol>
  )
}
