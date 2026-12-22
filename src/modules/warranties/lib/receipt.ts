// Turning what the expense bot read off a receipt into a purchase: its name
// and the photo's type. Pure; unit-tested in receipt.test.ts.

/** The expense bot keeps a foreign amount at the end of the note: "lunch · 12.00 EUR". */
const ORIGINAL_AMOUNT = /\s*·\s*[\d\s.,]+\s[A-Z]{3}$/

/**
 * The purchase's name: what the receipt said was bought, else the expense's
 * note (without a foreign amount), else the shop, else "Purchase". First
 * letter up, at most 120 characters (the column's limit).
 */
export function purchaseName(summary: string | null | undefined, note: string | null | undefined, shop: string | null | undefined) {
  const pick = [summary, note?.replace(ORIGINAL_AMOUNT, ""), shop].map((s) => (s ?? "").replace(/\s+/g, " ").trim()).find(Boolean) ?? "Purchase"
  const name = pick.charAt(0).toLocaleUpperCase("en") + pick.slice(1)
  return name.length > 120 ? `${name.slice(0, 119).trimEnd()}…` : name
}

/** The picture type from its first bytes (Telegram sends JPEG; images sent as files can be the others), or null. */
export function imageMime(bytes: Uint8Array): "image/jpeg" | "image/png" | "image/webp" | "image/gif" | null {
  const at = (i: number) => bytes[i] ?? -1
  const ascii = (from: number, text: string) => [...text].every((ch, i) => at(from + i) === ch.charCodeAt(0))
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return "image/jpeg"
  if (at(0) === 0x89 && ascii(1, "PNG")) return "image/png"
  if (ascii(0, "RIFF") && ascii(8, "WEBP")) return "image/webp"
  if (ascii(0, "GIF8")) return "image/gif"
  return null
}
