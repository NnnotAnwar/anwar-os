// Checksums and hashes with hash-wasm (WebAssembly). Pages here can't compile
// WebAssembly (no 'wasm-unsafe-eval' in the CSP), so the browser runs this in
// hash.worker.ts; tests run it in Node directly.
import {
  createBLAKE3,
  createCRC32,
  createHMAC,
  createMD5,
  createSHA1,
  createSHA256,
  createSHA3,
  createSHA384,
  createSHA512,
  createXXHash64,
  type IHasher,
} from "hash-wasm"

export type HashAlgo =
  | "sha256"
  | "sha1"
  | "sha384"
  | "sha512"
  | "md5"
  | "sha3-256"
  | "blake3"
  | "crc32"
  | "xxhash64"
  | "hmac-sha256"

export type AlgoInfo = {
  id: HashAlgo
  label: string
  digestBytes: number
  /** Shown next to the result. */
  note?: string
  /** Web Crypto's name, for the main-thread fallback when workers can't start. */
  webCrypto?: "SHA-1" | "SHA-256" | "SHA-384" | "SHA-512"
}

export const ALGORITHMS: AlgoInfo[] = [
  { id: "sha256", label: "SHA-256", digestBytes: 32, webCrypto: "SHA-256" },
  { id: "sha512", label: "SHA-512", digestBytes: 64, webCrypto: "SHA-512" },
  { id: "sha384", label: "SHA-384", digestBytes: 48, webCrypto: "SHA-384" },
  { id: "sha3-256", label: "SHA3-256", digestBytes: 32 },
  { id: "blake3", label: "BLAKE3", digestBytes: 32 },
  { id: "sha1", label: "SHA-1", digestBytes: 20, note: "Not for security", webCrypto: "SHA-1" },
  { id: "md5", label: "MD5", digestBytes: 16, note: "Not for security" },
  { id: "crc32", label: "CRC32", digestBytes: 4, note: "Checksum, not for security" },
  { id: "xxhash64", label: "xxHash64", digestBytes: 8, note: "Checksum, not for security" },
]

export const HMAC_INFO: AlgoInfo = { id: "hmac-sha256", label: "HMAC-SHA256", digestBytes: 32, webCrypto: "SHA-256" }

export const ALGO_BY_ID = Object.fromEntries([...ALGORITHMS, HMAC_INFO].map((a) => [a.id, a])) as Record<HashAlgo, AlgoInfo>

export const DEFAULT_ALGOS: HashAlgo[] = ["sha256", "sha1", "md5", "sha512"]

/** Display order, whatever order they were picked in. */
export function sortAlgos(algos: Iterable<HashAlgo>): HashAlgo[] {
  const order: HashAlgo[] = [...ALGORITHMS.map((a) => a.id), "hmac-sha256"]
  const set = new Set(algos)
  return order.filter((id) => set.has(id))
}

const encoder = new TextEncoder()

function createHasher(algo: HashAlgo, hmacKey: string): Promise<IHasher> {
  switch (algo) {
    case "sha256":
      return createSHA256()
    case "sha1":
      return createSHA1()
    case "sha384":
      return createSHA384()
    case "sha512":
      return createSHA512()
    case "md5":
      return createMD5()
    case "sha3-256":
      return createSHA3(256)
    case "blake3":
      return createBLAKE3()
    case "crc32":
      return createCRC32()
    case "xxhash64":
      return createXXHash64()
    case "hmac-sha256":
      return createHMAC(createSHA256(), encoder.encode(hmacKey))
  }
}

export type HashSet = {
  update(chunk: Uint8Array): void
  digest(): { algo: HashAlgo; bytes: Uint8Array }[]
}

/** One incremental hasher per algorithm, all fed the same chunks. */
export async function createHashSet(algos: readonly HashAlgo[], hmacKey = ""): Promise<HashSet> {
  const hashers = await Promise.all(
    algos.map(async (algo) => ({ algo, hasher: (await createHasher(algo, hmacKey)).init() })),
  )
  return {
    update(chunk) {
      for (const { hasher } of hashers) hasher.update(chunk)
    },
    digest() {
      return hashers.map(({ algo, hasher }) => ({ algo, bytes: hasher.digest("binary") }))
    },
  }
}

/** Hashes one buffer or UTF-8 string with every algorithm given. */
export async function hashAll(algos: readonly HashAlgo[], data: Uint8Array | string, hmacKey = "") {
  const set = await createHashSet(algos, hmacKey)
  set.update(typeof data === "string" ? encoder.encode(data) : data)
  return set.digest()
}

// ---------------------------------------------------------------------------
// Output and comparing

export function toHex(bytes: Uint8Array): string {
  let out = ""
  for (const b of bytes) out += b.toString(16).padStart(2, "0")
  return out
}

export function toBase64(bytes: Uint8Array): string {
  let binary = ""
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary)
}

/** What a pasted checksum could be: hex digits and/or base64 bytes, normalized for comparing. */
export type Expected = { hex: string | null; base64: string | null }

/**
 * Reads a pasted checksum. Accepts plain hex (any case, with spaces or colons
 * between bytes), sha256sum's "hash  filename" lines, "sha256:" prefixes,
 * SRI ("sha384-…") and base64 or base64url.
 */
export function parseExpected(input: string): Expected | null {
  let s = input.trim()
  if (!s) return null
  // BSD style: "SHA256 (file.iso) = abc…"
  const bsd = /^[\w-]+\s*\(.*\)\s*=\s*(\S+)$/.exec(s)
  if (bsd) s = bsd[1]
  // sha256sum style: "abc…  file.iso". Hex split into groups stays whole.
  const tokens = s.split(/\s+/)
  if (tokens.length > 1 && !tokens.every((t) => /^[0-9a-f:]+$/i.test(t))) s = tokens[0]
  // Prefixes: "sha256:abc…", "SHA256=abc…", SRI "sha384-abc…", "0x…".
  s = s.replace(/^(?:sha3?-?\d+|md5|sha1|blake3|crc32|xxh(?:ash)?64)[:=-]\s*/i, "").replace(/^0x/i, "")

  const hexCandidate = s.replace(/[\s:]/g, "")
  // The shortest digest here is CRC32: 4 bytes, 8 hex digits, 6 base64 characters.
  const hex = /^(?:[0-9a-f]{2}){4,}$/i.test(hexCandidate) ? hexCandidate.toLowerCase() : null

  const b64Candidate = s.replace(/\s/g, "").replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "")
  const base64 = /^[A-Za-z0-9+/]{6,}$/.test(b64Candidate) && b64Candidate.length % 4 !== 1 ? b64Candidate : null

  return hex || base64 ? { hex, base64 } : null
}

/** True when a digest matches what was pasted, as hex or as base64. */
export function matchesExpected(bytes: Uint8Array, expected: Expected): boolean {
  if (expected.hex && expected.hex === toHex(bytes)) return true
  if (expected.base64 && expected.base64 === toBase64(bytes).replace(/=+$/, "")) return true
  return false
}

/**
 * Algorithms not picked whose digest is as long as the pasted checksum, so a
 * mismatch can say "this looks like SHA-512; turn it on".
 */
export function sameLengthAlgos(expected: Expected, picked: readonly HashAlgo[]): AlgoInfo[] {
  const lengths = new Set<number>()
  if (expected.hex) lengths.add(expected.hex.length / 2)
  else if (expected.base64) lengths.add(Math.floor((expected.base64.length * 3) / 4))
  return ALGORITHMS.filter((a) => !picked.includes(a.id) && lengths.has(a.digestBytes))
}

export const FILE_CHUNK = 4 * 1024 * 1024

// ---------------------------------------------------------------------------
// Worker messages

export type HashSource = { kind: "text"; text: string } | { kind: "file"; file: Blob }

export type HashRequest =
  | { type: "hash"; id: number; source: HashSource; algos: HashAlgo[]; hmacKey: string }
  | { type: "cancel"; id: number }

export type HashResult = { algo: HashAlgo; bytes: Uint8Array }

export type HashReply =
  | { type: "ready" }
  | { type: "progress"; id: number; done: number; total: number }
  | { type: "done"; id: number; results: HashResult[] }
  | { type: "error"; id: number; message: string }
