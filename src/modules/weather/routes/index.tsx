import { Suspense } from "react"
import { Page } from "@/components/motion"
import { PageHeader } from "@/components/shell/page-header"
import { Skeleton } from "@/components/ui/skeleton"
import { asViewer, requireViewer } from "@/core/auth"
import { cn } from "@/lib/utils"
import { currentWeather, readAlertSettings } from "../actions"
import { AlertSettingsCard } from "../components/alert-settings"
import { AsOf } from "../components/as-of"
import { ConditionIcon } from "../components/condition-icon"
import { PlacePicker } from "../components/place-picker"
import { NextDays, NowBlock, SpellNote } from "../components/weather-parts"
import { clockAt } from "../lib/alert-settings"
import { condition, degrees, LIKELY_PERCENT, type WeatherToday } from "../lib/forecast"

export default function WeatherPage() {
  return (
    <Page>
      <div className="mx-auto grid w-full max-w-3xl gap-4">
        <PageHeader eyebrow="Outside" title="Weather" description="Now, the rest of today hour by hour, and the next few days. Also on Today, in osbot's morning brief and its rain alerts." />
        <Suspense fallback={<WeatherSkeleton />}>
          <Body />
        </Suspense>
      </div>
    </Page>
  )
}

async function Body() {
  const viewer = await requireViewer()
  const { place, weather } = await currentWeather()
  return (
    <>
      <section aria-label="Now" className="glass grid gap-4 rounded-xl p-4 md:p-5">
        {weather ? (
          <>
            <NowBlock w={weather} place={place.name} size="lg" />
            <SpellNote spell={weather.spell} />
            <AsOf fetchedAt={weather.fetchedAt} timeZone={weather.timezone} locale={viewer.locale} />
          </>
        ) : (
          <p className="text-meta text-muted-foreground">The forecast for {place.name} is unavailable right now. It&apos;ll be back once Open-Meteo answers again.</p>
        )}
      </section>
      {weather && weather.hours.length > 0 && <Hours w={weather} />}
      {weather && weather.next.length > 0 && (
        <section aria-labelledby="next-days" className="glass grid gap-3 rounded-xl p-4 md:p-5">
          <h2 id="next-days" className="text-card-title">
            Next days
          </h2>
          <NextDays days={weather.next} locale={viewer.locale} />
        </section>
      )}
      <section id="place" aria-labelledby="place-title" className="glass grid scroll-mt-20 gap-3 rounded-xl p-4 md:p-5">
        <h2 id="place-title" className="text-card-title">
          Place
        </h2>
        <PlacePicker key={`${place.latitude},${place.longitude}`} place={place} saved={place.saved} />
      </section>
      {viewer.role === "owner" && <Alerts place={place.name} timezone={viewer.timezone} />}
    </>
  )
}

/** osbot's rain and air alerts: only the owner has osbot. */
async function Alerts({ place, timezone }: { place: string; timezone: string }) {
  const settings = await asViewer(readAlertSettings)
  const mutedToday = settings.mutedOn === clockAt(new Date(), timezone).date
  return (
    <section id="alerts" aria-labelledby="alerts-title" className="glass grid scroll-mt-20 gap-3 rounded-xl p-4 md:p-5">
      <h2 id="alerts-title" className="text-card-title">
        Telegram alerts
      </h2>
      <AlertSettingsCard settings={settings} place={place} mutedToday={mutedToday} />
    </section>
  )
}

/** The rest of today: hour, sky, temperature and a bar for the chance of precipitation. */
function Hours({ w }: { w: WeatherToday }) {
  return (
    <section aria-labelledby="hours-title" className="glass grid gap-3 rounded-xl p-4 md:p-5">
      <h2 id="hours-title" className="text-card-title">
        Rest of today
      </h2>
      {/* Focusable: it scrolls sideways, and arrow keys only reach it with the focus. */}
      <ol tabIndex={0} aria-labelledby="hours-title" className="relative -mx-1 flex snap-x gap-1 overflow-x-auto rounded-lg px-1 pb-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        {w.hours.map((h) => {
          const c = condition(h.code, h.isDay)
          const chance = h.chance ?? 0
          return (
            <li key={h.time} className="grid w-12 shrink-0 snap-start justify-items-center gap-1.5 rounded-lg py-2 text-center">
              <span className="text-caption text-muted-foreground tabular-nums">{h.time.slice(11, 16)}</span>
              <ConditionIcon icon={c.icon} label={c.label} className="size-5" />
              <span className="text-small tabular-nums">{degrees(h.temp)}</span>
              <span className="grid h-8 w-1.5 items-end overflow-hidden rounded-full bg-track" aria-hidden>
                <span className={cn("chart-bar block w-full rounded-full", chance >= LIKELY_PERCENT ? "bg-sky-500 dark:bg-sky-400" : "bg-sky-500/40 dark:bg-sky-400/40")} style={{ height: `${chance}%` }} />
              </span>
              <span className={cn("text-caption tabular-nums", chance >= LIKELY_PERCENT ? "text-sky-700 dark:text-sky-300" : "text-muted-foreground")}>
                <span className="sr-only">Chance of rain </span>
                {h.chance === null ? "–" : `${chance}%`}
              </span>
            </li>
          )
        })}
      </ol>
    </section>
  )
}


/** Mirrors Body section by section (now, hours, next days, place), so nothing jumps when it loads. */
function WeatherSkeleton() {
  return (
    <div className="contents" aria-hidden>
      <div className="glass grid gap-4 rounded-xl p-4 md:p-5">
        <div className="flex items-center gap-3">
          <Skeleton className="size-14 rounded-full" />
          <div className="grid gap-1.5">
            <Skeleton className="h-9 w-28" />
            <Skeleton className="h-4 w-44" />
          </div>
        </div>
        <Skeleton className="h-3.5 w-36" />
      </div>
      <div className="glass grid gap-3 rounded-xl p-4 md:p-5">
        <Skeleton className="h-5 w-28" />
        <div className="flex gap-1 overflow-hidden pb-1">
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} className="h-35 w-12 shrink-0 rounded-lg" />
          ))}
        </div>
      </div>
      <div className="glass grid gap-3 rounded-xl p-4 md:p-5">
        <Skeleton className="h-5 w-24" />
        <div className="grid grid-cols-4 gap-1.5">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-21 rounded-lg" />
          ))}
        </div>
      </div>
      <div className="glass grid gap-3 rounded-xl p-4 md:p-5">
        <Skeleton className="h-5 w-16" />
        <Skeleton className="h-5 w-48" />
        <div className="flex gap-2">
          <Skeleton className="h-11 flex-1 rounded-lg md:h-9" />
          <Skeleton className="h-11 w-20 rounded-lg md:h-9" />
        </div>
        <Skeleton className="h-3.5 w-72 max-w-full" />
      </div>
    </div>
  )
}
