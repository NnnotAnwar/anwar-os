// Reads a product's price from a page's structured data only: JSON-LD
// (schema.org Product / Offer / AggregateOffer), then product / OpenGraph meta
// tags (product:price:amount), then microdata (itemprop="price"). No scraping
// of visible text, no guessing from the layout: a page without structured
// data has no price for us ("Price unavailable — check manually"). Pure, no
// DOM; unit-tested with HTML fixtures in parse.test.ts.

import { clean, decodeEntities, parseAttributes } from "@/modules/links/html-meta"
import { parseAmount } from "@/modules/budget/lib/money"

export const availabilities = ["in_stock", "out_of_stock", "preorder", "unknown"] as const
export type Availability = (typeof availabilities)[number]

export type ProductData = {
  title: string
  /** Absolute http(s) URL of the product picture, or "". */
  imageUrl: string
  /** og:site_name or the offer's seller, or "". */
  siteName: string
  /** Minor units (× 100), or null when the page has no structured price. */
  priceMinor: number | null
  /** ISO 4217, upper case, or null. */
  currency: string | null
  availability: Availability
  /** Where the price came from, for the detail page and debugging. */
  source: "json-ld" | "meta" | "microdata" | null
}

/** Largest price taken: 10 billion in major units would be a parsing accident. */
const MAX_MINOR = 1_000_000_000_000

/** schema.org availability (a URL or a bare name) or an og:availability word. */
export function availabilityOf(value: unknown): Availability {
  if (typeof value !== "string") return "unknown"
  const v = value.trim().toLowerCase().replace(/^https?:\/\/schema\.org\//, "").replace(/[\s_-]/g, "")
  if (["instock", "instoreonly", "onlineonly", "limitedavailability", "available", "in"].includes(v)) return "in_stock"
  if (["outofstock", "soldout", "discontinued", "oos", "out", "unavailable"].includes(v)) return "out_of_stock"
  if (["preorder", "presale", "backorder", "madetoorder", "pending"].includes(v)) return "preorder"
  return "unknown"
}

/**
 * A structured price to minor units. Numbers as is; schema.org text uses a dot
 * for decimals ("7990.00"), except that one dot before exactly three digits
 * after a 1–3 digit head groups thousands, as Czech shops write it ("1.299" is
 * 1 299: no shop price has three decimals); anything else ("7 990,-",
 * "1.299,00 €") goes through the Budget parser. Zero and negatives are no price.
 */
export function priceToMinor(value: unknown): number | null {
  let major: number | null = null
  if (typeof value === "number") major = value
  else if (typeof value === "string") {
    const text = decodeEntities(value).trim().replace(/,-$|\.-$/, "")
    if (/^[1-9]\d{0,2}\.\d{3}$/.test(text)) major = Number(text.replace(".", ""))
    else if (/^\d+(\.\d+)?$/.test(text)) major = Number(text)
    else {
      const parsed = parseAmount(text)
      if (parsed && parsed.sign !== "-") major = parsed.minor / 100
    }
  }
  if (major === null || !Number.isFinite(major) || major <= 0) return null
  const minor = Math.round(major * 100)
  return minor > 0 && minor < MAX_MINOR ? minor : null
}

export function currencyOf(value: unknown): string | null {
  if (typeof value !== "string") return null
  const v = value.trim().toUpperCase()
  if (/^[A-Z]{3}$/.test(v)) return v
  // A symbol instead of a code, which some shops put in priceCurrency.
  const symbols: Record<string, string> = { "KČ": "CZK", "€": "EUR", $: "USD", "£": "GBP", "ZŁ": "PLN", "₸": "KZT", "₽": "RUB" }
  return symbols[v] ?? null
}

function absolute(href: string, base: URL) {
  if (!href.trim()) return ""
  try {
    const url = new URL(href.trim(), base)
    return url.protocol === "http:" || url.protocol === "https:" ? url.href.slice(0, 2048) : ""
  } catch {
    return ""
  }
}

// --- JSON-LD -------------------------------------------------------------------

type Json = Record<string, unknown>
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v)
const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v])

function typesOf(node: Json): string[] {
  return asArray(node["@type"])
    .filter((t): t is string => typeof t === "string")
    .map((t) => t.replace(/^https?:\/\/schema\.org\//, ""))
}

/** The JSON-LD blocks of a page, parsed; broken ones are skipped. */
export function jsonLdBlocks(html: string): unknown[] {
  const out: unknown[] = []
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const attrs = parseAttributes(`<script ${m[1]}>`)
    if ((attrs.type ?? "").trim().toLowerCase() !== "application/ld+json") continue
    const text = m[2]!.trim().replace(/^<!--|-->$/g, "").replace(/^\s*\/\/\s*<!\[CDATA\[|\/\/\s*\]\]>\s*$/g, "")
    try {
      out.push(JSON.parse(text))
    } catch {
      // Some shops leave raw newlines in strings: one more try with them as spaces.
      try {
        out.push(JSON.parse(text.replace(/[\u0000-\u001f]+/g, " ")))
      } catch {
        /* not JSON */
      }
    }
  }
  return out
}

/** Product nodes: top level, inside @graph and a page's mainEntity. Not inside lists of other products. */
function productNodes(blocks: unknown[]): Json[] {
  const found: Json[] = []
  const visit = (node: unknown, depth: number) => {
    if (depth > 4) return
    for (const item of asArray(node)) {
      if (Array.isArray(item)) visit(item, depth + 1)
      if (!isObject(item)) continue
      const types = typesOf(item)
      if (types.includes("Product") || types.includes("ProductGroup") || types.includes("IndividualProduct") || types.includes("ProductModel")) {
        found.push(item)
        continue
      }
      if (item["@graph"]) visit(item["@graph"], depth + 1)
      if (item.mainEntity) visit(item.mainEntity, depth + 1)
    }
  }
  visit(blocks, 0)
  return found
}

type OfferData = { priceMinor: number; currency: string | null; availability: Availability; seller: string }

/** Every priced offer of a product (Offer, AggregateOffer, a priceSpecification, a group's variants). */
function offersOf(product: Json, depth = 0): OfferData[] {
  const out: OfferData[] = []
  const read = (offer: Json, fallbackAvailability: Availability) => {
    const spec = asArray(offer.priceSpecification).find(isObject)
    const price = priceToMinor(offer.price ?? offer.lowPrice ?? spec?.price ?? spec?.minPrice)
    if (price === null) return
    const seller = asArray(offer.seller).find(isObject)
    out.push({
      priceMinor: price,
      currency: currencyOf(offer.priceCurrency ?? spec?.priceCurrency),
      availability: offer.availability !== undefined ? availabilityOf(offer.availability) : fallbackAvailability,
      seller: typeof seller?.name === "string" ? seller.name : "",
    })
  }
  for (const offer of asArray(product.offers)) {
    if (!isObject(offer)) continue
    if (typesOf(offer).includes("AggregateOffer")) {
      const inner = asArray(offer.offers).filter(isObject)
      if (inner.length) for (const o of inner) read(o, availabilityOf(offer.availability))
      else read(offer, availabilityOf(offer.availability))
    } else read(offer, "unknown")
  }
  if (!out.length && depth === 0) for (const variant of asArray(product.hasVariant).filter(isObject).slice(0, 50)) out.push(...offersOf(variant, 1))
  return out
}

/** In stock first, then the lowest price: what you'd actually pay. */
function bestOffer(offers: OfferData[]): OfferData | null {
  const rank = (a: Availability) => (a === "in_stock" ? 0 : a === "unknown" ? 1 : a === "preorder" ? 2 : 3)
  return [...offers].sort((a, b) => rank(a.availability) - rank(b.availability) || a.priceMinor - b.priceMinor)[0] ?? null
}

function imageOf(value: unknown, base: URL): string {
  for (const item of asArray(value)) {
    if (typeof item === "string" && absolute(item, base)) return absolute(item, base)
    if (isObject(item)) {
      const url = item.contentUrl ?? item.url
      if (typeof url === "string" && absolute(url, base)) return absolute(url, base)
    }
  }
  return ""
}

function fromJsonLd(html: string, base: URL): Partial<ProductData> | null {
  const products = productNodes(jsonLdBlocks(html))
  // The product with a priced offer, else the first one for its name and picture.
  for (const product of products) {
    const offer = bestOffer(offersOf(product))
    if (!offer) continue
    return {
      title: typeof product.name === "string" ? product.name : "",
      imageUrl: imageOf(product.image, base),
      siteName: offer.seller,
      priceMinor: offer.priceMinor,
      currency: offer.currency,
      availability: offer.availability,
      source: "json-ld",
    }
  }
  const first = products[0]
  if (!first) return null
  return { title: typeof first.name === "string" ? first.name : "", imageUrl: imageOf(first.image, base) }
}

// --- meta tags and microdata ---------------------------------------------------

function stripped(html: string) {
  return html.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1\s*>/gi, "")
}

function metaTags(html: string) {
  const meta = new Map<string, string>()
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = parseAttributes(m[0])
    const key = (attrs.property ?? attrs.name ?? "").toLowerCase()
    if (key && attrs.content !== undefined && !meta.has(key)) meta.set(key, attrs.content)
  }
  return meta
}

/** The first element with itemprop="<name>": its content / href / value attribute, or its text. */
function itemprop(html: string, name: string): string | null {
  const re = new RegExp(`<([a-z][a-z0-9]*)\\b[^>]*\\bitemprop\\s*=\\s*["']?[^"'>]*\\b${name}\\b[^"'>]*["']?[^>]*>`, "gi")
  for (const m of html.matchAll(re)) {
    const attrs = parseAttributes(m[0])
    if (!(attrs.itemprop ?? "").split(/\s+/).includes(name)) continue
    const value = attrs.content ?? attrs.href ?? attrs.value ?? attrs.src
    if (value !== undefined) return value
    const rest = html.slice(m.index! + m[0].length)
    const end = rest.search(new RegExp(`</${m[1]}\\s*>`, "i"))
    const text = (end === -1 ? rest.slice(0, 200) : rest.slice(0, end)).replace(/<[^>]*>/g, " ")
    return clean(text, 200)
  }
  return null
}

function fromMeta(meta: Map<string, string>): Partial<ProductData> | null {
  const price = priceToMinor(meta.get("product:price:amount") ?? meta.get("og:price:amount") ?? meta.get("product:sale_price:amount"))
  if (price === null) return null
  return {
    priceMinor: price,
    currency: currencyOf(meta.get("product:price:currency") ?? meta.get("og:price:currency") ?? meta.get("product:sale_price:currency")),
    availability: availabilityOf(meta.get("product:availability") ?? meta.get("og:availability")),
    source: "meta",
  }
}

function fromMicrodata(html: string, base: URL): Partial<ProductData> | null {
  const start = html.search(/itemtype\s*=\s*["']?https?:\/\/schema\.org\/Product\b/i)
  if (start === -1) return null
  const scope = html.slice(start)
  const price = priceToMinor(itemprop(scope, "price") ?? itemprop(scope, "lowPrice"))
  if (price === null) return null
  const image = itemprop(scope, "image")
  return {
    title: itemprop(scope, "name") ?? "",
    imageUrl: image ? absolute(image, base) : "",
    priceMinor: price,
    currency: currencyOf(itemprop(scope, "priceCurrency")),
    availability: availabilityOf(itemprop(scope, "availability")),
    source: "microdata",
  }
}

/** Everything the page says about the product, structured data only. */
export function extractProduct(html: string, pageUrl: string | URL): ProductData {
  const base = new URL(pageUrl)
  const ld = fromJsonLd(html, base)
  const body = stripped(html)
  const meta = metaTags(body)
  const priced = ld?.priceMinor != null ? ld : (fromMeta(meta) ?? fromMicrodata(body, base))
  const titleTag = body.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)?.[1] ?? ""
  const title = clean(ld?.title || priced?.title || meta.get("og:title") || meta.get("twitter:title") || titleTag, 200)
  const image = ld?.imageUrl || priced?.imageUrl || absolute(meta.get("og:image") ?? meta.get("og:image:url") ?? meta.get("twitter:image") ?? "", base)
  return {
    title,
    imageUrl: image,
    siteName: clean(meta.get("og:site_name") || priced?.siteName || "", 80),
    priceMinor: priced?.priceMinor ?? null,
    currency: priced?.priceMinor != null ? (priced.currency ?? null) : null,
    availability: priced?.availability ?? "unknown",
    source: priced?.priceMinor != null ? (priced.source ?? null) : null,
  }
}
