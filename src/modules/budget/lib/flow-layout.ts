// Geometry for the money-flow chart: where each node and band goes. Pure, so
// it is tested without a browser (flow-layout.test.ts).
//
// Columns are evenly spaced. A node's height is its value at one scale for the
// whole chart, so every band is as thick where it leaves as where it arrives.
// Each node sits in a slot at least `minSlot` tall, so the two-line labels of
// small nodes never overlap; the chart grows taller instead. Subcategories
// start level with their parent where there is room.
//
// Two label modes: "outside" (wide screens: the first column's labels on the
// left, the last column's on the right) and "inside" (phones: labels sit in the
// gaps next to their node, so three columns fit 300 px without scrolling).

import type { FlowLink, FlowNode, MoneyFlow } from "./flow"

export type LabelSide = "left" | "right" | "top"

export type PlacedNode = FlowNode & {
  x: number
  y: number
  w: number
  h: number
  /** Where the label goes and which way it runs from there. */
  anchor: { x: number; y: number; side: LabelSide }
}

export type PlacedLink = FlowLink & {
  /** The band as an SVG path (two cubic curves). */
  path: string
  /** Middle of the band, for a tooltip. */
  mid: { x: number; y: number }
  thickness: number
}

export type FlowLayout = { width: number; height: number; columns: number; nodes: PlacedNode[]; links: PlacedLink[] }

export type LayoutOptions = {
  width: number
  /** The height the bars aim for before slots make the chart taller. */
  baseHeight: number
  labels: "outside" | "inside"
  /** At most this many columns (3 drops the subcategories). */
  maxColumns?: 3 | 4
  nodeWidth?: number
  /** Room for a label beside the first and last columns ("outside" only). */
  labelWidth?: number
  minSlot?: number
  gap?: number
  top?: number
  bottom?: number
}

const LABEL_GAP = 6

export function layoutFlow(flow: Pick<MoneyFlow, "nodes" | "links">, options: LayoutOptions): FlowLayout {
  const { width, baseHeight, labels, maxColumns = 4, nodeWidth = 10, labelWidth = 132, minSlot = 34, gap = 6, top = 30, bottom = 8 } = options
  const nodes = flow.nodes.filter((n) => n.column < maxColumns)
  const keep = new Set(nodes.map((n) => n.id))
  const links = flow.links.filter((l) => keep.has(l.source) && keep.has(l.target))
  if (nodes.length === 0) return { width, height: baseHeight, columns: 0, nodes: [], links: [] }

  const columns = Math.max(...nodes.map((n) => n.column)) + 1
  const byColumn = Array.from({ length: columns }, (_, c) => nodes.filter((n) => n.column === c))
  const total = nodes.find((n) => n.kind === "period")?.valueMinor ?? Math.max(...nodes.map((n) => n.valueMinor))

  // Column x: outside labels reserve room at both ends.
  const left = labels === "outside" ? labelWidth : 0
  const right = labels === "outside" ? labelWidth : 0
  const span = Math.max(0, width - left - right - nodeWidth)
  const colX = (c: number) => left + (columns === 1 ? 0 : (span * c) / (columns - 1))

  // One scale: the busiest column's bars and gaps fill the base height.
  const busiest = Math.max(...byColumn.map((col) => col.length))
  const k = Math.max(0, baseHeight - top - bottom - gap * (busiest - 1)) / (total || 1)
  const barHeight = (v: number) => Math.max(2, v * k)
  const slot = (v: number) => Math.max(barHeight(v), minSlot)

  // Stack the first three columns, then centre each on the tallest.
  const extent = (col: FlowNode[]) => col.reduce((s, n) => s + slot(n.valueMinor), 0) + gap * Math.max(0, col.length - 1)
  const mainExtent = Math.max(...byColumn.slice(0, 3).map(extent))
  const placed = new Map<string, PlacedNode>()
  for (let c = 0; c < Math.min(columns, 3); c++) {
    let y = top + (mainExtent - extent(byColumn[c]!)) / 2
    for (const n of byColumn[c]!) {
      const h = barHeight(n.valueMinor)
      const s = slot(n.valueMinor)
      placed.set(n.id, { ...n, x: colX(c), y: y + (s - h) / 2, w: nodeWidth, h, anchor: { x: 0, y: 0, side: "right" } })
      y += s + gap
    }
  }
  // Subcategories: in their parents' order, level with the parent when possible.
  let bottomEdge = top + mainExtent
  if (columns === 4) {
    const parentOf = new Map(links.filter((l) => l.target.startsWith("sub:")).map((l) => [l.target, l.source]))
    let y = top
    for (const n of byColumn[3]!) {
      const parent = placed.get(parentOf.get(n.id) ?? "")
      const h = barHeight(n.valueMinor)
      const s = slot(n.valueMinor)
      if (parent && n === byColumn[3]!.find((m) => parentOf.get(m.id) === parent.id)) y = Math.max(y, parent.y - (s - h) / 2)
      placed.set(n.id, { ...n, x: colX(3), y: y + (s - h) / 2, w: nodeWidth, h, anchor: { x: 0, y: 0, side: "right" } })
      y += s + gap
    }
    bottomEdge = Math.max(bottomEdge, y - gap)
  }

  // Labels.
  for (const n of placed.values()) {
    const cy = n.y + n.h / 2
    // In the top margin, above every column: a period bar centred lower than a
    // taller spending column would put it level with that column's first labels.
    if (n.kind === "period") n.anchor = { x: n.x + n.w / 2, y: Math.min(n.y, top) - 10, side: "top" }
    else if (labels === "outside") {
      n.anchor = n.column === 0 ? { x: n.x - LABEL_GAP, y: cy, side: "left" } : { x: n.x + n.w + LABEL_GAP, y: cy, side: "right" }
    } else {
      // Inside: the first column reads rightwards into its gap, the others leftwards into theirs.
      n.anchor = n.column === 0 ? { x: n.x + n.w + LABEL_GAP, y: cy, side: "right" } : { x: n.x - LABEL_GAP, y: cy, side: "left" }
    }
  }

  // Bands: stacked in the order the links come (flow.ts orders them as the nodes).
  const outAt = new Map<string, number>()
  const inAt = new Map<string, number>()
  const placedLinks: PlacedLink[] = []
  for (const l of links) {
    const s = placed.get(l.source)!
    const t = placed.get(l.target)!
    const thickness = Math.max(1, l.valueMinor * k)
    const sy0 = outAt.get(s.id) ?? s.y
    const ty0 = inAt.get(t.id) ?? t.y
    outAt.set(s.id, sy0 + thickness)
    inAt.set(t.id, ty0 + thickness)
    const x0 = s.x + s.w
    const x1 = t.x
    const xm = (x0 + x1) / 2
    const sy1 = sy0 + thickness
    const ty1 = ty0 + thickness
    const f = (v: number) => Math.round(v * 10) / 10
    placedLinks.push({
      ...l,
      thickness,
      mid: { x: f(xm), y: f((sy0 + sy1 + ty0 + ty1) / 4) },
      path: `M${f(x0)},${f(sy0)}C${f(xm)},${f(sy0)} ${f(xm)},${f(ty0)} ${f(x1)},${f(ty0)}L${f(x1)},${f(ty1)}C${f(xm)},${f(ty1)} ${f(xm)},${f(sy1)} ${f(x0)},${f(sy1)}Z`,
    })
  }

  const height = Math.ceil(Math.max(baseHeight, bottomEdge + bottom))
  return { width, height, columns, nodes: [...placed.values()], links: placedLinks }
}

/** A label that fits: names past `max` characters end in an ellipsis (the full name is in the tooltip and table). */
export function fitLabel(text: string, max = 18) {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text
}
