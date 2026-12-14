import { describe, expect, it } from "vitest"
import { EFF_LARGE_WORDLIST } from "./eff-wordlist"
import {
  CHARSETS,
  LOOK_ALIKES,
  generateMany,
  generatePassphrase,
  generatePassword,
  passphraseEntropy,
  passwordEntropy,
  passwordPools,
  pick,
  randomBelow,
  rateEntropy,
  type PassphraseOptions,
  type PasswordOptions,
  type RandomSource,
} from "./passwords"

/** A source that hands out the given 32-bit values in order, then fails loudly. */
function scripted(values: number[]): RandomSource & { used: number } {
  let i = 0
  const source = ((buffer: Uint32Array) => {
    for (let j = 0; j < buffer.length; j++) {
      if (i >= values.length) throw new Error("scripted source ran out")
      buffer[j] = values[i++]!
    }
    source.used = i
  }) as RandomSource & { used: number }
  source.used = 0
  return source
}

const ALL_SETS = { lower: true, upper: true, digits: true, symbols: true }
const pw = (patch: Partial<PasswordOptions> = {}): PasswordOptions => ({
  length: 20,
  sets: ALL_SETS,
  avoidLookAlikes: false,
  ...patch,
})
const phrase = (patch: Partial<PassphraseOptions> = {}): PassphraseOptions => ({
  words: 5,
  separator: "-",
  capitalize: false,
  addNumber: false,
  ...patch,
})

describe("randomBelow", () => {
  it("maps accepted values with a plain remainder", () => {
    expect(randomBelow(10, scripted([0]))).toBe(0)
    expect(randomBelow(10, scripted([17]))).toBe(7)
    expect(randomBelow(7776, scripted([7776 * 3 + 5]))).toBe(5)
  })

  it("rejects the biased top of the range and draws again", () => {
    // 2^32 = 429496729 × 10 + 6, so 4294967290…4294967295 would favour 0–5.
    const source = scripted([4294967290, 4294967295, 4294967289])
    expect(randomBelow(10, source)).toBe(9)
    expect(source.used).toBe(3)
  })

  it("accepts the last value below the limit", () => {
    const source = scripted([4294967289])
    expect(randomBelow(10, source)).toBe(9)
    expect(source.used).toBe(1)
  })

  it("never draws for n = 1 and covers the whole 32-bit range for n = 2^32", () => {
    expect(randomBelow(1, scripted([]))).toBe(0)
    expect(randomBelow(2 ** 32, scripted([4294967295]))).toBe(4294967295)
  })

  it("refuses ranges it can't serve", () => {
    expect(() => randomBelow(0)).toThrow(RangeError)
    expect(() => randomBelow(2.5)).toThrow(RangeError)
    expect(() => randomBelow(2 ** 32 + 1)).toThrow(RangeError)
  })

  it("is roughly uniform with the real crypto source", () => {
    const counts = new Array(6).fill(0)
    const n = 60_000
    for (let i = 0; i < n; i++) counts[randomBelow(6)]++
    // Each bucket expects 10 000; a fair die stays well within ±5 %.
    for (const c of counts) expect(Math.abs(c - n / 6)).toBeLessThan(500)
  })

  it("picks from a list", () => {
    expect(pick(["a", "b", "c"], scripted([5]))).toBe("c")
    expect(() => pick([])).toThrow(RangeError)
  })
})

describe("generatePassword", () => {
  it("has the requested length and only chosen characters", () => {
    for (const length of [8, 20, 64, 128]) {
      const password = generatePassword(pw({ length, sets: { lower: true, upper: false, digits: true, symbols: false } }))
      expect(password).toHaveLength(length)
      expect(password).toMatch(/^[a-z0-9]+$/)
    }
  })

  it("always includes at least one character of every chosen set", () => {
    for (let i = 0; i < 300; i++) {
      const password = generatePassword(pw({ length: 8 }))
      expect(password).toMatch(/[a-z]/)
      expect(password).toMatch(/[A-Z]/)
      expect(password).toMatch(/[0-9]/)
      expect([...password].some((c) => CHARSETS.symbols.includes(c))).toBe(true)
    }
  })

  it("redraws a password that misses a set", () => {
    // Digits only from "abc…0123456789" with lower + digits: alphabet index 26+ is a digit.
    const lowerAndDigits = pw({ length: 8, sets: { lower: true, upper: false, digits: true, symbols: false } })
    const allLower = Array(8).fill(0) // "aaaaaaaa": no digit, rejected
    const mixed = [26, 0, 0, 0, 0, 0, 0, 1] // "0aaaaaab"
    const source = scripted([...allLower, ...mixed])
    expect(generatePassword(lowerAndDigits, source)).toBe("0aaaaaab")
    expect(source.used).toBe(16)
  })

  it("leaves out look-alikes when asked", () => {
    for (let i = 0; i < 200; i++) {
      const password = generatePassword(pw({ length: 64, avoidLookAlikes: true }))
      for (const c of LOOK_ALIKES) expect(password).not.toContain(c)
    }
  })

  it("refuses lengths outside 8–128 and an empty selection", () => {
    expect(() => generatePassword(pw({ length: 7 }))).toThrow(RangeError)
    expect(() => generatePassword(pw({ length: 129 }))).toThrow(RangeError)
    expect(() => generatePassword(pw({ sets: { lower: false, upper: false, digits: false, symbols: false } }))).toThrow(
      RangeError,
    )
  })
})

describe("passwordEntropy", () => {
  it("is length × log2(pool) for a single set", () => {
    expect(passwordEntropy(pw({ length: 10, sets: { lower: false, upper: false, digits: true, symbols: false } }))).toBeCloseTo(
      10 * Math.log2(10),
      10,
    )
  })

  it("subtracts the passwords rejected for missing a set", () => {
    // Lower + digits, length 8: 36^8 − 26^8 − 10^8 valid passwords.
    const options = pw({ length: 8, sets: { lower: true, upper: false, digits: true, symbols: false } })
    expect(passwordEntropy(options)).toBeCloseTo(Math.log2(36 ** 8 - 26 ** 8 - 10 ** 8), 8)
    expect(passwordEntropy(options)).toBeLessThan(8 * Math.log2(36))
  })

  it("matches the usual figures for all sets", () => {
    const pool = 26 + 26 + 10 + CHARSETS.symbols.length
    const bits = passwordEntropy(pw({ length: 20 }))
    expect(bits).toBeLessThan(20 * Math.log2(pool))
    expect(bits).toBeGreaterThan(20 * Math.log2(pool) - 1)
  })

  it("counts the smaller pool without look-alikes", () => {
    const pools = passwordPools({ sets: ALL_SETS, avoidLookAlikes: true })
    expect(pools.join("")).not.toMatch(/[Il1|O0]/)
    expect(pools.join("").length).toBe(26 + 26 + 10 + CHARSETS.symbols.length - LOOK_ALIKES.length)
    expect(passwordEntropy(pw({ avoidLookAlikes: true }))).toBeLessThan(passwordEntropy(pw()))
  })

  it("stays finite at 128 characters", () => {
    expect(Number.isFinite(passwordEntropy(pw({ length: 128 })))).toBe(true)
  })
})

describe("EFF wordlist", () => {
  it("has 7 776 distinct lowercase words", () => {
    expect(EFF_LARGE_WORDLIST).toHaveLength(7776)
    expect(new Set(EFF_LARGE_WORDLIST).size).toBe(7776)
    expect(EFF_LARGE_WORDLIST.every((w) => /^[a-z-]+$/.test(w))).toBe(true)
    expect(EFF_LARGE_WORDLIST[0]).toBe("abacus")
    expect(EFF_LARGE_WORDLIST.at(-1)).toBe("zoom")
  })
})

describe("generatePassphrase", () => {
  const list = ["alpha", "bravo", "charlie", "delta"]

  it("joins the chosen words with the separator", () => {
    expect(generatePassphrase(phrase({ words: 3 }), list, scripted([0, 1, 2]))).toBe("alpha-bravo-charlie")
    expect(generatePassphrase(phrase({ words: 3, separator: " " }), list, scripted([3, 3, 0]))).toBe("delta delta alpha")
    expect(generatePassphrase(phrase({ words: 3, separator: "_", capitalize: true }), list, scripted([0, 1, 2]))).toBe(
      "Alpha_Bravo_Charlie",
    )
  })

  it("puts a random digit between words for the digit separator", () => {
    expect(generatePassphrase(phrase({ words: 3, separator: "digit" }), list, scripted([0, 1, 2, 7, 4]))).toBe(
      "alpha7bravo4charlie",
    )
  })

  it("adds one digit to one random word", () => {
    // Words 0,1,2 then the word index (1) and the digit (5).
    expect(generatePassphrase(phrase({ words: 3, addNumber: true }), list, scripted([0, 1, 2, 1, 5]))).toBe(
      "alpha-bravo5-charlie",
    )
  })

  it("uses the requested number of real words", () => {
    for (let words = 3; words <= 10; words++) {
      const parts = generatePassphrase(phrase({ words, separator: " " }), EFF_LARGE_WORDLIST).split(" ")
      expect(parts).toHaveLength(words)
      for (const part of parts) expect(EFF_LARGE_WORDLIST).toContain(part)
    }
  })

  it("refuses word counts outside 3–10", () => {
    expect(() => generatePassphrase(phrase({ words: 2 }), list)).toThrow(RangeError)
    expect(() => generatePassphrase(phrase({ words: 11 }), list)).toThrow(RangeError)
  })
})

describe("passphraseEntropy", () => {
  it("is about 12.9 bits a word from the EFF list", () => {
    expect(passphraseEntropy(phrase({ words: 6 }), 7776)).toBeCloseTo(6 * Math.log2(7776), 10)
    expect(passphraseEntropy(phrase({ words: 6, capitalize: true }), 7776)).toBeCloseTo(77.55, 2)
  })

  it("adds the digit separators and the extra number", () => {
    const base = 5 * Math.log2(7776)
    expect(passphraseEntropy(phrase({ separator: "digit" }), 7776)).toBeCloseTo(base + 4 * Math.log2(10), 10)
    expect(passphraseEntropy(phrase({ addNumber: true }), 7776)).toBeCloseTo(base + Math.log2(50), 10)
  })
})

describe("rateEntropy", () => {
  it("reads bits in plain words", () => {
    expect(rateEntropy(30).label).toBe("Weak")
    expect(rateEntropy(50).label).toBe("Fair")
    expect(rateEntropy(77).label).toBe("Strong")
    expect(rateEntropy(130).label).toBe("Very strong")
  })
})

describe("generateMany", () => {
  it("returns distinct results", () => {
    let i = 0
    const values = ["a", "a", "b", "c", "b", "d"]
    expect(generateMany(3, () => values[i++]!)).toEqual(["a", "b", "c"])
  })
})
