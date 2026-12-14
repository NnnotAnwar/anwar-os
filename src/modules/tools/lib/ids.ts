// Unique IDs: generating UUIDs, ULIDs and short random IDs, and reading back
// what a pasted UUID or ULID says about itself (version, variant, time).
import { monotonicFactory } from "ulid"
import { v7 as uuidv7 } from "uuid"

export type IdKind = "uuid4" | "uuid7" | "ulid" | "nanoid"

export const ID_COUNT = { min: 1, max: 100 }
export const NANOID_LENGTH = { min: 4, max: 64 }

export const NANOID_ALPHABETS = {
  url: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-",
  alnum: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789",
  lower: "abcdefghijklmnopqrstuvwxyz0123456789",
} as const
export type NanoAlphabet = keyof typeof NANOID_ALPHABETS

export type IdOptions = {
  kind: IdKind
  count: number
  /** UUIDs only. */
  uppercase: boolean
  /** UUIDs only: 32 hex digits without the dashes. */
  noHyphens: boolean
  nanoLength: number
  nanoAlphabet: NanoAlphabet
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const UUID4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
export const UUID7_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
/** Crockford base32; the first character is 0–7 so the value fits in 128 bits. */
export const ULID_RE = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/i

type RandomBytes = (n: number) => Uint8Array
const cryptoBytes: RandomBytes = (n) => crypto.getRandomValues(new Uint8Array(n))

/**
 * A short random ID like NanoID's: each character is drawn uniformly from the
 * alphabet. Bytes are masked to the next power of two and out-of-range values
 * are thrown away (rejection sampling), so no character is more likely than another.
 */
export function nanoid(length: number, alphabet: string, randomBytes: RandomBytes = cryptoBytes): string {
  if (alphabet.length < 2 || alphabet.length > 256) throw new RangeError("Alphabet must have 2–256 characters")
  const mask = (2 << (31 - Math.clz32((alphabet.length - 1) | 1))) - 1
  // Enough bytes for one pass in most cases; ~1.6× covers the rejected share.
  const step = Math.min(65536, Math.ceil((1.6 * mask * length) / alphabet.length))
  let id = ""
  while (id.length < length) {
    const bytes = randomBytes(step)
    for (let i = 0; i < bytes.length && id.length < length; i++) {
      const index = bytes[i] & mask
      if (index < alphabet.length) id += alphabet[index]
    }
  }
  return id
}

function formatUuid(id: string, o: Pick<IdOptions, "uppercase" | "noHyphens">) {
  let out = o.noHyphens ? id.replaceAll("-", "") : id
  if (o.uppercase) out = out.toUpperCase()
  return out
}

/** A batch of IDs. v7 UUIDs and ULIDs come out in time order, even within one millisecond. */
export function generateIds(o: IdOptions): string[] {
  const count = Math.min(ID_COUNT.max, Math.max(ID_COUNT.min, Math.floor(o.count)))
  const out: string[] = []
  if (o.kind === "ulid") {
    const next = monotonicFactory()
    for (let i = 0; i < count; i++) out.push(next())
  } else if (o.kind === "nanoid") {
    for (let i = 0; i < count; i++) out.push(nanoid(o.nanoLength, NANOID_ALPHABETS[o.nanoAlphabet]))
  } else {
    for (let i = 0; i < count; i++) out.push(formatUuid(o.kind === "uuid4" ? crypto.randomUUID() : uuidv7(), o))
  }
  return out
}

/** Bits of randomness in one ID, for the "how unique" hint. */
export function randomBits(o: Pick<IdOptions, "kind" | "nanoLength" | "nanoAlphabet">): number {
  switch (o.kind) {
    case "uuid4":
      return 122
    case "uuid7":
      return 74 // rand_a (12) + rand_b (62); the uuid library uses part of it as a counter within a millisecond
    case "ulid":
      return 80
    case "nanoid":
      return o.nanoLength * Math.log2(NANOID_ALPHABETS[o.nanoAlphabet].length)
  }
}

// ---------------------------------------------------------------------------
// Inspecting

export type Inspection =
  | { ok: false; message: string }
  | {
      ok: true
      format: "UUID" | "ULID"
      /** Canonical lowercase UUID form (a ULID's 128 bits written as a UUID). */
      uuid: string
      ulid?: string
      version?: number
      versionLabel?: string
      variant?: string
      /** Milliseconds since 1970 for v1/v6/v7 and ULIDs. */
      time?: number
      /** v1/v6 count 100 ns ticks; the digits below a millisecond, 0–9999. */
      subMsTicks?: number
      special?: "nil" | "max"
    }

const VERSION_LABELS: Record<number, string> = {
  1: "Time-based (Gregorian)",
  2: "DCE Security",
  3: "Name-based (MD5)",
  4: "Random",
  5: "Name-based (SHA-1)",
  6: "Reordered time-based",
  7: "Unix time-ordered",
  8: "Custom",
}

/** 100 ns ticks between 1582-10-15 (the Gregorian epoch) and 1970-01-01. */
// (The project targets ES2017, so BigInt(…) instead of 123n literals.)
const GREGORIAN_OFFSET = BigInt("122192928000000000")
const TICKS_PER_MS = BigInt(10000)

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"

function variantOf(nibble: number): string {
  if ((nibble & 0b1000) === 0) return "NCS (reserved)"
  if ((nibble & 0b0100) === 0) return "RFC 9562"
  if ((nibble & 0b0010) === 0) return "Microsoft (reserved)"
  return "Future (reserved)"
}

function hexToUuid(hex: string) {
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** Decodes a ULID's 26 Crockford characters into 32 hex digits. */
export function ulidToHex(ulid: string): string {
  const base = BigInt(32)
  let value = BigInt(0)
  for (const ch of ulid.toUpperCase()) value = value * base + BigInt(CROCKFORD.indexOf(ch))
  return value.toString(16).padStart(32, "0")
}

/** Encodes 32 hex digits as a ULID (26 Crockford characters). */
export function hexToUlid(hex: string): string {
  let value = BigInt(`0x${hex}`)
  let out = ""
  for (let i = 0; i < 26; i++) {
    out = CROCKFORD[Number(value & BigInt(31))] + out
    value >>= BigInt(5)
  }
  return out
}

function uuidTime(hex: string, version: number): Pick<Extract<Inspection, { ok: true }>, "time" | "subMsTicks"> {
  if (version === 7) return { time: Number.parseInt(hex.slice(0, 12), 16) }
  if (version !== 1 && version !== 6) return {}
  const ticks =
    version === 1
      ? BigInt(`0x${hex.slice(13, 16)}${hex.slice(8, 12)}${hex.slice(0, 8)}`) // time_hi, time_mid, time_low
      : BigInt(`0x${hex.slice(0, 12)}${hex.slice(13, 16)}`) // time_high, time_mid, time_low
  const unixTicks = ticks - GREGORIAN_OFFSET
  // Floor division, so dates before 1970 round the same way as after.
  const ms =
    unixTicks >= BigInt(0) ? unixTicks / TICKS_PER_MS : -((-unixTicks + TICKS_PER_MS - BigInt(1)) / TICKS_PER_MS)
  return { time: Number(ms), subMsTicks: Number(unixTicks - ms * TICKS_PER_MS) }
}

/**
 * Reads a pasted UUID (with or without dashes, braces or a urn:uuid: prefix)
 * or ULID and says what it is.
 */
export function inspectId(input: string): Inspection {
  const raw = input.trim().replace(/^urn:uuid:/i, "").replace(/^\{(.*)\}$/, "$1").trim()
  if (!raw) return { ok: false, message: "Paste a UUID or ULID." }

  if (raw.length === 26) {
    if (!ULID_RE.test(raw)) {
      const message = /^[0-7]/.test(raw)
        ? "Not a ULID: use 0–9 and A–Z without I, L, O and U."
        : "Not a ULID: the first character is 0–7."
      return { ok: false, message }
    }
    const ulid = raw.toUpperCase()
    const hex = ulidToHex(ulid)
    return { ok: true, format: "ULID", ulid, uuid: hexToUuid(hex), time: Number.parseInt(hex.slice(0, 12), 16) }
  }

  const hex = raw.replaceAll("-", "").toLowerCase()
  const dashedOk = !raw.includes("-") || UUID_RE.test(raw)
  if (hex.length !== 32 || !/^[0-9a-f]{32}$/.test(hex) || !dashedOk) {
    return { ok: false, message: "Not a UUID (32 hex digits, usually 8-4-4-4-12) or a ULID (26 characters)." }
  }
  const uuid = hexToUuid(hex)
  if (/^0{32}$/.test(hex)) return { ok: true, format: "UUID", uuid, special: "nil" }
  if (/^f{32}$/.test(hex)) return { ok: true, format: "UUID", uuid, special: "max" }

  const variantNibble = Number.parseInt(hex[16], 16)
  const variant = variantOf(variantNibble)
  // The version field only means something in the RFC variant.
  if (variant !== "RFC 9562") return { ok: true, format: "UUID", uuid, variant }
  const version = Number.parseInt(hex[12], 16)
  return {
    ok: true,
    format: "UUID",
    uuid,
    ulid: version === 7 ? hexToUlid(hex) : undefined,
    variant,
    version,
    versionLabel: VERSION_LABELS[version] ?? "Unknown version",
    ...uuidTime(hex, version),
  }
}
