import { Suspense } from "react"
import NextLink from "next/link"
import { ChartBar } from "@/components/icons"
import { EmptyState } from "@/components/list/shortcut-hint"
import { Page, Reveal, SkeletonExit, Fill } from "@/components/motion"
import { Rolling } from "@/components/motion/rolling"
import { PageHeader } from "@/components/shell/page-header"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
import { AnalyticsNav } from "../components/analytics-nav"
import { DailyBars, formatDay, RankedList } from "../components/charts"
import { ShiftellaNav } from "../components/shiftella-nav"
import {
  parseSpan,
  platformLabels,
  platformParts,
  SHIFTELLA_PLATFORMS,
  SHIFTELLA_SPANS,
  type ShiftellaCount,
  type ShiftellaSpan,
  type ShiftellaSummary,
} from "../lib/shiftella"
import { shiftellaUsage } from "../shiftella-source"

export default function ShiftellaPage({ searchParams }: PageProps<"/app/analytics/shiftella">) {
  return (
    <Page>
      <div className="mx-auto grid w-full max-w-5xl gap-4">
        <PageHeader
          eyebrow="Shiftella"
          title="Analytics"
          description="How many devices open the Shiftella app each day. Anonymous counts from Shiftella itself: no account, no IP address, nothing that links a device across days."
        />
        <div className="flex flex-wrap gap-2">
          <AnalyticsNav current="/app/analytics/shiftella" />
          <ShiftellaNav current="/app/analytics/shiftella" />
        </div>
        <Suspense
          fallback={
            <SkeletonExit>
              <UsageSkeleton />
            </SkeletonExit>
          }
        >
          <Reveal>
            <Usage searchParams={searchParams} />
          </Reveal>
        </Suspense>
      </div>
    </Page>
  )
}

function SpanPicker({ span }: { span: ShiftellaSpan }) {
  return (
    <nav aria-label="Period" className="segmented justify-self-start">
      {SHIFTELLA_SPANS.map((d) => (
        <NextLink
          key={d}
          href={`/app/analytics/shiftella?span=${d}`}
          aria-current={span === d ? "page" : undefined}
          scroll={false}
          className={cn(
            "text-small flex min-h-9 items-center rounded-lg px-3 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-11",
            span === d && "segment-active text-foreground",
          )}
        >
          {d} days
        </NextLink>
      ))}
    </nav>
  )
}

async function Usage({ searchParams }: Pick<PageProps<"/app/analytics/shiftella">, "searchParams">) {
  const span = parseSpan((await searchParams).span)
  const usage = await shiftellaUsage(span)

  if (usage.status === "not_configured") {
    return (
      <EmptyState icon={ChartBar} title="Shiftella isn't connected">
        Set SHIFTELLA_USAGE_URL and SHIFTELLA_USAGE_TOKEN on the server. The token is the same one Shiftella&apos;s
        usage-export function checks.
      </EmptyState>
    )
  }
  if (usage.status === "unavailable") {
    return (
      <EmptyState icon={ChartBar} title="Shiftella didn't answer">
        The usage export is down, slow or refused the token. This page tries again on the next visit.
      </EmptyState>
    )
  }

  const s = usage.summary
  return (
    <div className="grid gap-4">
      <SpanPicker span={span} />
      {s.deviceDays === 0 ? (
        <EmptyState icon={ChartBar} title={`No app opens in the last ${span} days`}>
          Opens of the Android and iOS apps, and of the web app while signed in, appear here within 15 minutes.
        </EmptyState>
      ) : (
        <Overview s={s} span={span} />
      )}
    </div>
  )
}

const num = (v: number, digits = 0) => v.toLocaleString("en", { maximumFractionDigits: digits })
const pct = (v: number) => v.toLocaleString("en", { style: "percent", maximumFractionDigits: 0 })
const split = (by: ShiftellaSummary["today"]["byPlatform"]) =>
  platformParts(by)
    .map((p) => `${platformLabels[p.platform]} ${num(p.devices)}`)
    .join(" · ")

const regionNames = new Intl.DisplayNames(["en"], { type: "region" })
function countryName(code: string) {
  if (!code) return "Unknown"
  try {
    return regionNames.of(code) ?? code
  } catch {
    return code
  }
}

const ranked = (rows: ShiftellaCount[], label: (key: string) => string = (k) => k || "Unknown") =>
  rows.slice(0, 8).map((r) => ({ key: r.key || "—", label: label(r.key), views: r.devices }))

function Overview({ s, span }: { s: ShiftellaSummary; span: ShiftellaSpan }) {
  const busiest = s.days.reduce((best, d) => (d.devices > best.devices ? d : best), s.days[0]!)
  const platforms = SHIFTELLA_PLATFORMS.map((p) => ({ platform: p, devices: s.days.reduce((sum, d) => sum + d.byPlatform[p], 0) }))

  return (
    <>
      <section className="glass grid gap-4 rounded-xl p-4 [--glass-shadow:var(--shadow-glass-lg)] md:p-6" aria-labelledby="devices-heading">
        <div className="flex flex-wrap items-end gap-x-8 gap-y-3">
          <div className="grid gap-0.5">
            <h2 id="devices-heading" className="text-eyebrow text-text-accent">
              Devices today
            </h2>
            <p className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-metric tabular-nums">
                <Rolling value={num(s.today.devices)} />
              </span>
              {s.today.devices > 0 && <span className="text-meta tabular-nums text-muted-foreground">{split(s.today.byPlatform)}</span>}
            </p>
          </div>
          <Stat label="Per day" value={num(s.avgPerDay, 1)} hint={`average over ${span} days`} />
          <Stat label="Opens" value={num(s.opens)} hint={`${num(s.opensPerDevice, 1)} per device a day`} />
          <Stat label="Signed in" value={pct(s.signedInShare)} hint="of devices" />
          {busiest.devices > 0 && <Stat label="Busiest day" value={`${formatDay(busiest.day)} · ${num(busiest.devices)}`} />}
        </div>
        <DailyBars daily={s.days.map((d) => ({ day: d.day, views: d.devices }))} noun={["device", "devices"]} zone="Prague" average />
      </section>

      <div className="grid items-start gap-4 md:grid-cols-2">
        <Card title="Platforms" hint="device-days">
          <ul className="grid gap-2">
            {platforms.map((p) => {
              const share = s.deviceDays ? Math.round((p.devices / s.deviceDays) * 100) : 0
              return (
                <li key={p.platform} className="grid gap-1">
                  <div className="text-body flex justify-between">
                    <span>{platformLabels[p.platform]}</span>
                    <span className="tabular-nums text-muted-foreground">
                      {share}% · {num(p.devices)}
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-track" aria-hidden>
                    <Fill percent={share} className="bg-accent-500/80" />
                  </div>
                </li>
              )
            })}
          </ul>
        </Card>
        <Card title="Countries" hint="device-days">
          <RankedList rows={ranked(s.countries, countryName)} empty="No country known yet." />
        </Card>
        <Card title="Systems" hint="device-days">
          <RankedList rows={ranked(s.systems)} empty="No system known yet." />
        </Card>
        <Card title="App versions" hint="Android and iOS">
          <RankedList rows={ranked(s.versions)} empty="No phone app opens in this period." />
        </Card>
      </div>
      <p className="text-caption text-muted-foreground">
        Days are in Prague time. A device counts once a day; the phone apps count every launch and every return after 30
        minutes, the web app only while signed in. Refreshed every 15 minutes.
      </p>
    </>
  )
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="grid gap-0.5">
      <p className="text-caption text-muted-foreground">{label}</p>
      <p className="text-body-strong tabular-nums">
        <Rolling value={value} />
      </p>
      {hint && <p className="text-caption text-muted-foreground">{hint}</p>}
    </div>
  )
}

function Card({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="glass grid gap-3 rounded-xl p-4">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-card-title">{title}</h2>
        {hint && <p className="text-caption text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </section>
  )
}

function UsageSkeleton() {
  return (
    <div className="grid gap-4" aria-hidden>
      <Skeleton className="h-9 w-64" />
      <div className="glass grid gap-4 rounded-xl p-4 md:p-6">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-40 w-full" />
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <Skeleton className="h-48 rounded-xl" />
        <Skeleton className="h-48 rounded-xl" />
      </div>
    </div>
  )
}
