// Packing lists: the built-in templates, adding items without duplicates, and
// progress. Pure; client-safe.

export const MAX_PACKING_ITEMS = 300
export const MAX_ITEM_CHARS = 120
export const MAX_TEMPLATE_ITEMS = 200

/** Templates every owner has; their own ones (saved from a trip's list) come after. */
export const builtinTemplates = [
  {
    key: "weekend",
    name: "Weekend",
    items: [
      "Phone charger",
      "Power bank",
      "Toothbrush and toothpaste",
      "Deodorant",
      "Underwear",
      "Socks",
      "T-shirts",
      "Trousers",
      "Sleepwear",
      "Light jacket",
      "Medication",
      "Wallet and cards",
      "Headphones",
    ],
  },
  {
    key: "beach",
    name: "Beach",
    items: [
      "Swimwear",
      "Beach towel",
      "Sunscreen",
      "After-sun",
      "Sunglasses",
      "Hat",
      "Flip-flops",
      "Shorts",
      "T-shirts",
      "Light dress or shirt",
      "Water bottle",
      "Insect repellent",
      "Book",
      "Waterproof phone pouch",
    ],
  },
  {
    key: "winter",
    name: "Winter",
    items: [
      "Winter jacket",
      "Thermal underwear",
      "Fleece or sweater",
      "Warm socks",
      "Hat",
      "Gloves",
      "Scarf",
      "Waterproof boots",
      "Lip balm",
      "Hand cream",
      "Sunglasses",
      "Hand warmers",
    ],
  },
] as const satisfies readonly {
  key: string
  name: string
  items: readonly string[]
}[]

export type BuiltinTemplateKey = (typeof builtinTemplates)[number]["key"]

/** "builtin:weekend" for a built-in template; an owner's own template is its id. */
export const builtinRef = (key: BuiltinTemplateKey) => `builtin:${key}`

export function builtinByRef(ref: string) {
  return builtinTemplates.find((t) => builtinRef(t.key) === ref) ?? null
}

/** One item per line; trimmed, empty lines dropped, cut to MAX_ITEM_CHARS. */
export function parseItems(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/^\s*[-*•]\s*/, "")
        .trim()
        .slice(0, MAX_ITEM_CHARS),
    )
    .filter(Boolean)
}

const norm = (s: string) => s.trim().toLocaleLowerCase()

/** The items of `adding` that aren't on the list yet (case-insensitive), each once. */
export function newItems(existing: readonly string[], adding: readonly string[]): string[] {
  const seen = new Set(existing.map(norm))
  const out: string[] = []
  for (const item of adding) {
    const text = item.trim().slice(0, MAX_ITEM_CHARS)
    if (!text || seen.has(norm(text))) continue
    seen.add(norm(text))
    out.push(text)
  }
  return out
}

export type PackingProgress = {
  packed: number
  total: number
  percent: number
}

export function packingProgress(items: readonly { checked: boolean }[]): PackingProgress {
  const total = items.length
  const packed = items.filter((i) => i.checked).length
  return {
    packed,
    total,
    percent: total ? Math.round((packed / total) * 100) : 0,
  }
}
