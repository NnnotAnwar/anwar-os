/**
 * Password and passphrase generation. Every random choice goes through
 * `randomBelow`, which draws from crypto.getRandomValues and rejects the top
 * slice of the 32-bit range that would make some results more likely than
 * others (modulo bias). The random source is injectable for tests.
 */

/** Fills the array with random 32-bit values, like crypto.getRandomValues. */
export type RandomSource = (buffer: Uint32Array) => void

export const cryptoSource: RandomSource = (buffer) => {
  crypto.getRandomValues(buffer)
}

const RANGE = 2 ** 32

/** A uniform integer in [0, n), for 1 ≤ n ≤ 2³². */
export function randomBelow(n: number, source: RandomSource = cryptoSource): number {
  if (!Number.isInteger(n) || n < 1 || n > RANGE) throw new RangeError(`randomBelow: n must be an integer in 1…2^32, got ${n}`)
  if (n === 1) return 0
  // The largest multiple of n that fits in 32 bits: values at or above it are redrawn.
  const limit = RANGE - (RANGE % n)
  const buffer = new Uint32Array(1)
  for (;;) {
    source(buffer)
    const value = buffer[0]!
    if (value < limit) return value % n
  }
}

export function pick<T>(items: readonly T[], source: RandomSource = cryptoSource): T {
  if (items.length === 0) throw new RangeError("pick: empty list")
  return items[randomBelow(items.length, source)]!
}

// --- Passwords -------------------------------------------------------------

export const CHARSETS = {
  lower: "abcdefghijklmnopqrstuvwxyz",
  upper: "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  digits: "0123456789",
  // No quotes, backslash, backtick or space: they break shell commands, CSV and some sign-up forms.
  symbols: "!#$%&()*+,-./:;<=>?@[]^_{|}~",
} as const

export type CharsetKey = keyof typeof CHARSETS
export const CHARSET_KEYS = Object.keys(CHARSETS) as CharsetKey[]

/** Characters that are easy to misread or mistype from paper: I l 1 | O 0. */
export const LOOK_ALIKES = "Il1|O0"

export const PASSWORD_LENGTH = { min: 8, max: 128 } as const

export type PasswordOptions = {
  length: number
  sets: Record<CharsetKey, boolean>
  avoidLookAlikes: boolean
}

/** The characters each chosen set contributes, look-alikes removed if asked. */
export function passwordPools(options: Pick<PasswordOptions, "sets" | "avoidLookAlikes">): string[] {
  return CHARSET_KEYS.filter((key) => options.sets[key])
    .map((key) => (options.avoidLookAlikes ? [...CHARSETS[key]].filter((c) => !LOOK_ALIKES.includes(c)).join("") : CHARSETS[key]))
    .filter((pool) => pool.length > 0)
}

function checkPasswordOptions(options: PasswordOptions, pools: string[]) {
  const { length } = options
  if (!Number.isInteger(length) || length < PASSWORD_LENGTH.min || length > PASSWORD_LENGTH.max) {
    throw new RangeError(`Password length must be ${PASSWORD_LENGTH.min}–${PASSWORD_LENGTH.max}`)
  }
  if (pools.length === 0) throw new RangeError("Choose at least one kind of character")
}

/**
 * A password using only the chosen sets, with at least one character of each.
 * Draws every character uniformly from all chosen characters and redraws the
 * whole password when a set is missing, so the result is uniform over all
 * passwords that meet the rule (unlike "one of each, then shuffle", which
 * favours passwords with exactly one digit or symbol).
 */
export function generatePassword(options: PasswordOptions, source: RandomSource = cryptoSource): string {
  const pools = passwordPools(options)
  checkPasswordOptions(options, pools)
  const alphabet = [...pools.join("")]
  for (;;) {
    let password = ""
    for (let i = 0; i < options.length; i++) password += alphabet[randomBelow(alphabet.length, source)]
    if (pools.every((pool) => [...password].some((c) => pool.includes(c)))) return password
  }
}

/**
 * Bits of entropy of `generatePassword` with these options: log2 of the number
 * of passwords it can produce, each equally likely. That is length × log2(pool)
 * minus the small share of passwords rejected for missing a set, counted with
 * inclusion–exclusion over the sets.
 */
export function passwordEntropy(options: PasswordOptions): number {
  const pools = passwordPools(options)
  if (pools.length === 0 || options.length < 1) return 0
  const total = pools.reduce((n, pool) => n + pool.length, 0)
  // Probability that a uniformly drawn password contains every set.
  let pValid = 0
  for (let mask = 0; mask < 1 << pools.length; mask++) {
    let missing = 0
    let bits = 0
    pools.forEach((pool, i) => {
      if (mask & (1 << i)) {
        missing += pool.length
        bits++
      }
    })
    pValid += (bits % 2 ? -1 : 1) * ((total - missing) / total) ** options.length
  }
  return options.length * Math.log2(total) + Math.log2(pValid)
}

// --- Passphrases -----------------------------------------------------------

export const SEPARATORS = ["-", " ", ".", "_", "digit"] as const
export type Separator = (typeof SEPARATORS)[number]

export const WORD_COUNT = { min: 3, max: 10 } as const

export type PassphraseOptions = {
  words: number
  separator: Separator
  capitalize: boolean
  /** Appends one random digit to one randomly chosen word. */
  addNumber: boolean
}

function checkPassphraseOptions(options: PassphraseOptions, wordlist: readonly string[]) {
  if (!Number.isInteger(options.words) || options.words < WORD_COUNT.min || options.words > WORD_COUNT.max) {
    throw new RangeError(`Word count must be ${WORD_COUNT.min}–${WORD_COUNT.max}`)
  }
  if (wordlist.length < 2) throw new RangeError("The wordlist is empty")
}

const capitalized = (word: string) => word.charAt(0).toUpperCase() + word.slice(1)

export function generatePassphrase(
  options: PassphraseOptions,
  wordlist: readonly string[],
  source: RandomSource = cryptoSource,
): string {
  checkPassphraseOptions(options, wordlist)
  const words = Array.from({ length: options.words }, () => {
    const word = pick(wordlist, source)
    return options.capitalize ? capitalized(word) : word
  })
  if (options.addNumber) {
    const at = randomBelow(words.length, source)
    words[at] += String(randomBelow(10, source))
  }
  if (options.separator !== "digit") return words.join(options.separator)
  return words.reduce((phrase, word) => `${phrase}${randomBelow(10, source)}${word}`)
}

/**
 * Bits of entropy of `generatePassphrase`: log2(list size) per word, plus
 * log2(10) per digit separator, plus log2(10 × words) for the added number
 * (which digit, on which word). Capitalizing every word adds nothing.
 */
export function passphraseEntropy(options: PassphraseOptions, wordlistSize: number): number {
  if (options.words < 1 || wordlistSize < 1) return 0
  let bits = options.words * Math.log2(wordlistSize)
  if (options.separator === "digit") bits += (options.words - 1) * Math.log2(10)
  if (options.addNumber) bits += Math.log2(10 * options.words)
  return bits
}

// --- Labels ----------------------------------------------------------------

export type EntropyRating = { label: string; tone: "weak" | "fair" | "strong" | "great" }

/**
 * A plain-words reading of the bits, for a password an attacker can't guess
 * any smarter than by trying every combination.
 */
export function rateEntropy(bits: number): EntropyRating {
  if (bits < 45) return { label: "Weak", tone: "weak" }
  if (bits < 65) return { label: "Fair", tone: "fair" }
  if (bits < 100) return { label: "Strong", tone: "strong" }
  return { label: "Very strong", tone: "great" }
}

/** Generate `count` items with `make`, all different (a repeat is redrawn). */
export function generateMany(count: number, make: () => string): string[] {
  const seen = new Set<string>()
  // A bounded loop: with tiny spaces (never reachable from the UI's minimums) it returns fewer.
  for (let tries = 0; seen.size < count && tries < count * 20; tries++) seen.add(make())
  return [...seen]
}
