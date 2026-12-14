// Pure helpers for the Text from photo tool: which language models to load,
// how big an image to hand the engine, and tidying the recognised text.

export const OCR_LANGUAGES = [
  { code: "eng", label: "English" },
  { code: "ces", label: "Czech" },
  { code: "rus", label: "Russian" },
  { code: "kaz", label: "Kazakh" },
] as const

export type OcrLang = (typeof OCR_LANGUAGES)[number]["code"]

export const DEFAULT_LANGS: OcrLang[] = ["eng", "ces"]

const CODES = new Set<string>(OCR_LANGUAGES.map((l) => l.code))
const isLang = (value: unknown): value is OcrLang => typeof value === "string" && CODES.has(value)

/** The chosen languages in the chips' order, without duplicates or unknown codes. */
export function normaliseLangs(langs: readonly string[]): OcrLang[] {
  const chosen = new Set(langs.filter(isLang))
  return OCR_LANGUAGES.map((l) => l.code).filter((code) => chosen.has(code))
}

/**
 * The order models are handed to tesseract: the first leads, and on test
 * images English first cost Czech its diacritics ("žluťoučký" → "Zlufoucky"),
 * Kazakh before Russian misread Russian ("съешь" → "сьешь"), while English
 * after Czech lost little (an odd "q" → "g"). So: Czech, Russian, Kazakh, English.
 */
const LEAD_ORDER: OcrLang[] = ["ces", "rus", "kaz", "eng"]

/** Languages → tesseract's lang string ("ces+eng"). Nothing chosen reads as English. */
export function tesseractLangs(langs: readonly string[]): string {
  const chosen = new Set(normaliseLangs(langs))
  const list = LEAD_ORDER.filter((code) => chosen.has(code))
  return (list.length > 0 ? list : ["eng"]).join("+")
}

/** Flips one language; the last one can't be switched off. */
export function toggleLang(langs: readonly string[], code: OcrLang): OcrLang[] {
  const list = normaliseLangs(langs)
  if (list.includes(code)) return list.length > 1 ? list.filter((c) => c !== code) : list
  return normaliseLangs([...list, code])
}

/** The saved choice (localStorage JSON) → languages, or the default when missing or malformed. */
export function parseSavedLangs(raw: string | null): OcrLang[] {
  if (!raw) return DEFAULT_LANGS
  try {
    const value: unknown = JSON.parse(raw)
    if (!Array.isArray(value)) return DEFAULT_LANGS
    const list = normaliseLangs(value.filter((v): v is string => typeof v === "string"))
    return list.length > 0 ? list : DEFAULT_LANGS
  } catch {
    return DEFAULT_LANGS
  }
}

/** Longest side handed to the engine: big enough for small print, small enough for a phone's memory. */
export const MAX_EDGE = 2500
/** Images smaller than this on their longest side (screenshots, crops) are enlarged: small letters read badly. */
export const MIN_EDGE = 1000

/**
 * The size to draw a photo at before recognition: huge photos shrink to
 * `maxEdge` on the long side, small images grow (at most 2×) towards `minEdge`,
 * everything else stays as it is. Aspect ratio is kept.
 */
export function targetSize(width: number, height: number, maxEdge = MAX_EDGE, minEdge = MIN_EDGE) {
  const long = Math.max(width, height)
  if (!(long > 0)) return { width: 0, height: 0, scale: 1 }
  let scale = 1
  if (long > maxEdge) scale = maxEdge / long
  else if (long < minEdge) scale = Math.min(2, minEdge / long)
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    scale,
  }
}

export type Rotation = 0 | 90 | 180 | 270

/** Adds a quarter turn (±90) to a rotation, wrapping round. */
export function turn(rotation: Rotation, by: 90 | -90): Rotation {
  return (((rotation + by) % 360) + 360) % 360 as Rotation
}

/** Width and height after rotating. */
export function rotatedSize(width: number, height: number, rotation: Rotation) {
  return rotation === 90 || rotation === 270 ? { width: height, height: width } : { width, height }
}

/**
 * Tidies the engine's output: words hyphenated across a line break are joined
 * ("ná-\nvod" → "návod"), trailing spaces go, runs of blank lines shrink to
 * one, and with `joinLines` the lines of each paragraph become one line.
 */
export function cleanupText(text: string, { joinLines = false }: { joinLines?: boolean } = {}): string {
  let out = text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+$/gm, "")
    // A letter, a hyphen at the end of the line, a lower-case letter next: one word split in two.
    .replace(/(\p{L})[-­‐]\n[ \t]*(\p{Ll})/gu, "$1$2")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
  if (joinLines) out = out.replace(/([^\n])\n(?=[^\n])/g, "$1 ")
  return out
}

/** Adds the text from one more photo below what's there, a blank line between. */
export function appendText(existing: string, next: string): string {
  const a = existing.trimEnd()
  const b = next.trim()
  if (!a) return b
  if (!b) return a
  return `${a}\n\n${b}`
}

/** Words below this confidence (0–100) are marked as unsure. */
export const UNSURE_BELOW = 60

export type OcrWord = { text: string; confidence: number }
export type OcrLine = OcrWord[]

/** Mean word confidence, 0–100, rounded; null without words. */
export function meanConfidence(lines: readonly OcrLine[]): number | null {
  const words = lines.flat().filter((w) => w.text.trim())
  if (words.length === 0) return null
  return Math.round(words.reduce((sum, w) => sum + w.confidence, 0) / words.length)
}

export function countUnsure(lines: readonly OcrLine[], below = UNSURE_BELOW): number {
  return lines.flat().filter((w) => w.text.trim() && w.confidence < below).length
}

/** A file name for the downloaded text, from the first photo's name. */
export function textFileName(photoName: string | undefined): string {
  const base = (photoName ?? "")
    .replace(/\.[^./\\]+$/, "")
    .replace(/[\\/:*?"<>|]+/g, "")
    .trim()
  return `${base || "text-from-photo"}.txt`
}
