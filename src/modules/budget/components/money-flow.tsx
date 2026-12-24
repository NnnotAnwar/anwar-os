"use client"

import Link from "next/link"
import { Fragment, useCallback, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react"
import { NAV_FORWARD } from "@/components/motion"
import { cn } from "@/lib/utils"
import { fillClass } from "../lib/colors"
import { sharePercent, type FlowNode, type MoneyFlow } from "../lib/flow"
import { fitLabel, layoutFlow, type PlacedLink, type PlacedNode } from "../lib/flow-layout"
import { formatMoney } from "../lib/money"
import { CategoryDot } from "./bits"

// The money-flow (Sankey) chart: income → the period → spending → subcategories.
// Drawn as SVG at the container's real width (measured before it's drawn), so
// 12px labels stay 12px on a phone. Wide: four columns, labels outside. Narrow: three columns, labels in
// the gaps (subcategories stay in the table). Hover, tap or focus a node or a
// band for its details; arrow keys move between nodes. The table under the
// chart has every number, for screen readers and for reading.

/** Below this width the chart drops subcategories and puts labels inside. */
const WIDE = 600

type Active = { kind: "node"; id: string } | { kind: "link"; index: number } | null

/** Whole units: the chart is for proportions; the table keeps the cents. */
const whole = (minor: number, currency: string, locale: string) => formatMoney(Math.round(minor / 100) * 100, currency, locale)

/** What a node's share is a share of, and the share. */
function shareOf(n: FlowNode, flow: MoneyFlow, parent: FlowNode | undefined): { pct: string; of: string } {
  switch (n.column) {
    case 0:
      return n.kind === "fromSavings"
        ? { pct: sharePercent(n.valueMinor, flow.expenseMinor), of: "of spending" }
        : { pct: sharePercent(n.valueMinor, flow.incomeMinor), of: "of income" }
    case 2:
      return n.kind === "saved"
        ? { pct: sharePercent(n.valueMinor, flow.incomeMinor), of: "of income" }
        : { pct: sharePercent(n.valueMinor, flow.expenseMinor), of: "of spending" }
    case 3:
      return { pct: sharePercent(n.valueMinor, parent?.valueMinor ?? flow.expenseMinor), of: `of ${parent?.label ?? "spending"}` }
    default:
      return { pct: "100", of: "" }
  }
}

const fit = (px: number) => Math.max(280, Math.round(px))

/**
 * The chart, once its width is known. The server can't know it, and a chart
 * drawn at a guessed 720px and shrunk onto a phone shows 5px labels until the
 * page hydrates; so until it's measured (in the ref, before the first paint)
 * it's an empty box of the chart's height.
 */
export function MoneyFlowChart(props: { flow: MoneyFlow; locale: string; title: string }) {
  const [width, setWidth] = useState<number | null>(null)
  const measure = useCallback((el: HTMLDivElement | null) => {
    if (!el) return
    setWidth(fit(el.getBoundingClientRect().width))
    const observer = new ResizeObserver(([entry]) => entry && setWidth(fit(entry.contentRect.width)))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return (
    <div ref={measure} className="grid gap-2">
      {width === null ? <div aria-hidden className="h-80 sm:h-[380px]" /> : <Chart {...props} width={width} />}
    </div>
  )
}

function Chart({ flow, locale, title, width }: { flow: MoneyFlow; locale: string; title: string; width: number }) {
  const [active, setActive] = useState<Active>(null)
  const nodeRefs = useRef(new Map<string, SVGGElement>())

  const wide = width >= WIDE
  const layout = useMemo(
    () => layoutFlow(flow, { width, baseHeight: wide ? 380 : 320, labels: wide ? "outside" : "inside", maxColumns: wide ? 4 : 3, labelWidth: width >= 760 ? 140 : 124 }),
    [flow, width, wide],
  )
  const currency = flow.baseCurrency
  const money = (minor: number) => whole(minor, currency, locale)
  const byId = useMemo(() => new Map(flow.nodes.map((n) => [n.id, n])), [flow.nodes])
  const parentOf = useMemo(() => new Map(flow.links.filter((l) => l.target.startsWith("sub:")).map((l) => [l.target, l.source])), [flow.links])
  const hasDetails = flow.nodes.some((n) => n.column === 3)

  // What lights up: a node's own bands (and a category's subcategories), or one band.
  const lit = useMemo(() => {
    if (!active) return null
    const set = new Set<number>()
    layout.links.forEach((l, i) => {
      if (active.kind === "link" ? i === active.index : l.source === active.id || l.target === active.id) set.add(i)
    })
    return set
  }, [active, layout.links])
  const litNodes = useMemo(() => {
    if (!lit) return null
    const ids = new Set<string>()
    for (const i of lit) {
      ids.add(layout.links[i]!.source)
      ids.add(layout.links[i]!.target)
    }
    return ids
  }, [lit, layout.links])

  function nodeText(n: FlowNode) {
    if (n.kind === "period") return `${n.label}: ${money(flow.incomeMinor)} in, ${money(flow.expenseMinor)} out`
    const { pct, of } = shareOf(n, flow, byId.get(parentOf.get(n.id) ?? ""))
    return `${n.label}: ${money(n.valueMinor)}, ${pct} % ${of}`
  }

  function onKey(e: KeyboardEvent<SVGGElement>, n: PlacedNode) {
    const column = layout.nodes.filter((m) => m.column === n.column)
    const i = column.findIndex((m) => m.id === n.id)
    let next: PlacedNode | undefined
    if (e.key === "ArrowDown") next = column[i + 1]
    else if (e.key === "ArrowUp") next = column[i - 1]
    else if (e.key === "ArrowRight") next = layout.nodes.find((m) => layout.links.some((l) => l.source === n.id && l.target === m.id)) ?? layout.nodes.find((m) => m.column === n.column + 1)
    else if (e.key === "ArrowLeft") next = layout.nodes.find((m) => layout.links.some((l) => l.target === n.id && l.source === m.id)) ?? layout.nodes.find((m) => m.column === n.column - 1)
    else if (e.key === "Escape") {
      setActive(null)
      return
    } else return
    e.preventDefault()
    if (next) nodeRefs.current.get(next.id)?.focus()
  }

  const hoverOnly = (fn: () => void) => (e: PointerEvent) => {
    if (e.pointerType === "mouse") fn()
  }
  const toggle = (next: Exclude<Active, null>) =>
    setActive((cur) => (cur && cur.kind === next.kind && (cur.kind === "node" ? cur.id === (next as { id: string }).id : cur.index === (next as { index: number }).index) ? null : next))

  const tip = active && (active.kind === "node" ? tipForNode(layout.nodes.find((n) => n.id === active.id)) : tipForLink(layout.links[active.index]))

  function tipForNode(n: PlacedNode | undefined) {
    if (!n) return null
    const rightHalf = n.x + n.w / 2 > layout.width / 2
    const x = rightHalf ? n.x - 8 : n.x + n.w + 8
    const y = n.kind === "period" ? n.y + 24 : n.y + n.h / 2
    let body: ReactNode
    if (n.kind === "period") {
      body = (
        <>
          <span>In {money(flow.incomeMinor)}</span>
          <span>Out {money(flow.expenseMinor)}</span>
          <span className="text-muted-foreground">
            {flow.netMinor >= 0 ? `Saved ${money(flow.netMinor)}` : `From savings ${money(-flow.netMinor)}`}
          </span>
        </>
      )
    } else {
      const { pct, of } = shareOf(n, flow, byId.get(parentOf.get(n.id) ?? ""))
      body = (
        <>
          <span>{money(n.valueMinor)}</span>
          <span className="text-muted-foreground">
            {pct} % {of}
          </span>
          {n.members && (
            <span className="mt-1 grid gap-0.5 border-t border-hairline pt-1">
              {n.members.slice(0, 6).map((m) => (
                <span key={m.label} className="flex justify-between gap-3">
                  <span className="truncate">{m.label}</span>
                  <span>{money(m.valueMinor)}</span>
                </span>
              ))}
              {n.members.length > 6 && <span className="text-muted-foreground">and {n.members.length - 6} more</span>}
            </span>
          )}
        </>
      )
    }
    return { x, y, flip: rightHalf, title: n.label, body }
  }

  function tipForLink(l: PlacedLink | undefined) {
    if (!l) return null
    const s = byId.get(l.source)
    const t = byId.get(l.target)
    if (!s || !t) return null
    const rightHalf = l.mid.x > layout.width / 2
    const of = l.source === "period" ? (t.kind === "saved" ? flow.incomeMinor : flow.expenseMinor) : s.kind === "period" ? flow.incomeMinor : s.column === 0 ? (s.kind === "fromSavings" ? flow.expenseMinor : flow.incomeMinor) : s.valueMinor
    const ofLabel = l.source === "period" ? (t.kind === "saved" ? "of income" : "of spending") : s.column === 0 ? (s.kind === "fromSavings" ? "of spending" : "of income") : `of ${s.label}`
    return {
      x: rightHalf ? l.mid.x - 8 : l.mid.x + 8,
      y: l.mid.y,
      flip: rightHalf,
      title: `${s.label} → ${t.label}`,
      body: (
        <>
          <span>{money(l.valueMinor)}</span>
          <span className="text-muted-foreground">
            {sharePercent(l.valueMinor, of)} % {ofLabel}
          </span>
        </>
      ),
    }
  }

  const describe = `Money flow for ${title}: ${money(flow.incomeMinor)} came in and ${money(flow.expenseMinor)} went out${
    flow.netMinor > 0 ? `, ${money(flow.netMinor)} saved` : flow.netMinor < 0 ? `, ${money(-flow.netMinor)} from savings` : ""
  }. Tab to each category for its amount; the table below lists every flow.`

  return (
    <>
      <div className="relative" onPointerLeave={hoverOnly(() => setActive(null))}>
        <svg
          width={layout.width}
          height={layout.height}
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          className="block max-w-full touch-pan-y overflow-visible select-none"
          role="group"
          aria-label={describe}
          onClick={(e) => {
            if (e.target === e.currentTarget) setActive(null)
          }}
        >
          {/* The money flows in from the left (globals.css). */}
          <g aria-hidden className="chart-wipe">
            {layout.links.map((l, i) => {
              const target = byId.get(l.target)
              const source = byId.get(l.source)
              // Bands into the period wear the income's colour; bands out wear the spending's.
              const colorNode = l.target === "period" ? source : target
              return (
                <path
                  key={`${l.source}>${l.target}`}
                  d={l.path}
                  className={cn(
                    fillClass(colorNode?.color ?? null),
                    "cursor-pointer transition-opacity motion-reduce:transition-none",
                    lit ? (lit.has(i) ? "opacity-60" : "opacity-10") : "opacity-30",
                  )}
                  onPointerEnter={hoverOnly(() => setActive({ kind: "link", index: i }))}
                  onClick={(e) => {
                    e.stopPropagation()
                    toggle({ kind: "link", index: i })
                  }}
                />
              )
            })}
          </g>
          {layout.nodes.map((n) => {
            const dim = litNodes && !litNodes.has(n.id)
            const { pct } = shareOf(n, flow, byId.get(parentOf.get(n.id) ?? ""))
            const anchor = n.anchor.side === "left" ? "end" : n.anchor.side === "right" ? "start" : "middle"
            const name = n.kind === "period" ? n.label : fitLabel(n.label, wide ? 18 : 16)
            const amount = n.kind === "period" ? null : `${money(n.valueMinor)} · ${pct} %`
            const neutral = n.kind === "period" || n.kind === "saved" || n.kind === "fromSavings" || n.kind === "other"
            const isActive = active?.kind === "node" && active.id === n.id
            return (
              <g
                key={n.id}
                ref={(el) => {
                  if (el) nodeRefs.current.set(n.id, el)
                  else nodeRefs.current.delete(n.id)
                }}
                role="img"
                tabIndex={0}
                aria-label={nodeText(n)}
                className={cn("cursor-pointer outline-none", dim && "opacity-40", "transition-opacity motion-reduce:transition-none")}
                onPointerEnter={hoverOnly(() => setActive({ kind: "node", id: n.id }))}
                onClick={(e) => {
                  e.stopPropagation()
                  toggle({ kind: "node", id: n.id })
                }}
                onFocus={() => setActive({ kind: "node", id: n.id })}
                onBlur={() => setActive((cur) => (cur?.kind === "node" && cur.id === n.id ? null : cur))}
                onKeyDown={(e) => onKey(e, n)}
              >
                {/* A bigger, invisible hit area than the bar. */}
                <rect x={n.x - 6} y={n.y - 4} width={n.w + 12} height={n.h + 8} className="fill-transparent" />
                <rect
                  x={n.x}
                  y={n.y}
                  width={n.w}
                  height={n.h}
                  rx={2}
                  className={cn(
                    neutral ? (n.kind === "period" ? "fill-foreground/70" : "fill-muted-foreground") : fillClass(n.color),
                    isActive && "stroke-ring stroke-2",
                    "[g:focus-visible>&]:stroke-ring [g:focus-visible>&]:stroke-[3px]",
                  )}
                  strokeDasharray={n.kind === "saved" || n.kind === "fromSavings" ? "3 2" : undefined}
                />
                <text
                  x={n.anchor.x}
                  y={n.anchor.y}
                  textAnchor={anchor}
                  className="fill-foreground [stroke:var(--glass-menu)] text-[12px] font-semibold [paint-order:stroke] [stroke-linejoin:round]"
                  strokeWidth={3}
                  dominantBaseline={amount ? "auto" : "middle"}
                  dy={amount ? -1 : 0}
                >
                  {name}
                </text>
                {amount && (
                  <text
                    x={n.anchor.x}
                    y={n.anchor.y}
                    dy={13}
                    textAnchor={anchor}
                    className="fill-muted-foreground [stroke:var(--glass-menu)] text-[11px] tabular-nums [paint-order:stroke] [stroke-linejoin:round]"
                    strokeWidth={3}
                  >
                    {amount}
                  </text>
                )}
              </g>
            )
          })}
        </svg>
        {tip && (
          <div
            aria-hidden
            className="glass glass-menu text-caption pointer-events-none absolute z-10 grid max-w-56 min-w-36 gap-0.5 rounded-lg p-2 tabular-nums"
            style={{
              left: tip.x,
              top: Math.max(0, Math.min(layout.height - 40, tip.y)),
              transform: `translate(${tip.flip ? "-100%" : "0"}, -50%)`,
            }}
          >
            <span className="font-semibold">{tip.title}</span>
            {tip.body}
          </div>
        )}
      </div>
      {!wide && hasDetails && <p className="text-caption text-muted-foreground">Subcategories are in the table below, or on a wider screen.</p>}
    </>
  )
}

/** Every flow as a table: the chart's fallback for screen readers, and for reading exact amounts. */
export function MoneyFlowTable({ flow, locale, month }: { flow: MoneyFlow; locale: string; month: string | null }) {
  const money = (minor: number) => formatMoney(minor, flow.baseCurrency, locale)
  const inNodes = flow.nodes.filter((n) => n.column === 0)
  const outNodes = flow.nodes.filter((n) => n.column === 2)
  const children = (id: string) => {
    const ids = new Set(flow.links.filter((l) => l.source === id).map((l) => l.target))
    return flow.nodes.filter((n) => n.column === 3 && ids.has(n.id))
  }
  const row = { money, month }

  return (
    <table className="text-meta w-full table-fixed tabular-nums">
      <colgroup>
        <col />
        <col className="w-32" />
        <col className="w-16" />
      </colgroup>
      <thead>
        <tr className="text-caption text-left text-muted-foreground">
          <th scope="col" className="px-2 py-2 font-medium">
            Category
          </th>
          <th scope="col" className="px-2 py-2 text-right font-medium">
            Amount
          </th>
          <th scope="col" className="px-2 py-2 text-right font-medium">
            Share
          </th>
        </tr>
      </thead>
      <tbody className="divide-y divide-hairline">
        <tr>
          <th scope="rowgroup" colSpan={3} className="text-eyebrow px-2 pt-3 pb-1 text-left text-text-accent">
            Money in · {money(flow.incomeMinor)}
          </th>
        </tr>
        {inNodes.map((n) => (
          <FlowRow
            key={n.id}
            {...row}
            n={n}
            of={n.kind === "fromSavings" ? flow.expenseMinor : flow.incomeMinor}
            ofLabel={n.kind === "fromSavings" ? "of spending" : "of income"}
          />
        ))}
      </tbody>
      <tbody className="divide-y divide-hairline">
        <tr>
          <th scope="rowgroup" colSpan={3} className="text-eyebrow px-2 pt-4 pb-1 text-left text-text-accent">
            Money out · {money(flow.expenseMinor)}
          </th>
        </tr>
        {outNodes.map((n) => (
          <Fragment key={n.id}>
            <FlowRow {...row} n={n} of={n.kind === "saved" ? flow.incomeMinor : flow.expenseMinor} ofLabel={n.kind === "saved" ? "of income" : "of spending"} />
            {children(n.id).map((c) => (
              <FlowRow key={c.id} {...row} n={c} of={n.valueMinor} ofLabel={`of ${n.label}`} indent />
            ))}
          </Fragment>
        ))}
      </tbody>
    </table>
  )
}

function FlowRow({
  n,
  of,
  ofLabel,
  indent,
  money,
  month,
}: {
  n: FlowNode
  of: number
  ofLabel: string
  indent?: boolean
  money: (minor: number) => string
  month: string | null
}) {
  const category = n.kind === "expense" || n.kind === "income" || n.kind === "detail"
  const q = new URLSearchParams()
  if (month) q.set("month", month)
  q.set("category", n.categoryId ?? "none")
  // Transactions open by month, so links only for a month's flow.
  const link = month && category ? `/app/budget/transactions?${q}` : null
  const name = (
    <span className={cn("flex min-w-0 items-center gap-2", indent && "pl-5")}>
      <CategoryDot color={category ? n.color : null} />
      <span className="min-w-0 truncate" title={n.label}>
        {n.label}
      </span>
    </span>
  )
  return (
    <>
      <tr>
        <th scope="row" className="px-2 py-1.5 text-left font-medium">
          {link ? (
            <Link href={link} transitionTypes={NAV_FORWARD} className="relative touch-target block rounded outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">
              {name}
            </Link>
          ) : (
            name
          )}
        </th>
        <td className="px-2 py-1.5 text-right whitespace-nowrap">{money(n.valueMinor)}</td>
        <td className="px-2 py-1.5 text-right whitespace-nowrap text-muted-foreground">
          {sharePercent(n.valueMinor, of)} %<span className="sr-only"> {ofLabel}</span>
        </td>
      </tr>
      {n.members && (
        <tr>
          <td colSpan={3} className="text-caption px-2 pb-1.5 pl-7 text-muted-foreground">
            {n.members.map((m) => `${m.label} ${money(m.valueMinor)}`).join(" · ")}
          </td>
        </tr>
      )}
    </>
  )
}
