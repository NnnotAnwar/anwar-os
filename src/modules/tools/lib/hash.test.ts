import { describe, expect, it } from "vitest"
import { createHashSet, hashAll, matchesExpected, parseExpected, sameLengthAlgos, toBase64, toHex, type HashAlgo } from "./hash"

async function hex(algo: HashAlgo, data: string | Uint8Array, key = "") {
  const [r] = await hashAll([algo], data, key)
  return toHex(r.bytes)
}

describe("known vectors", () => {
  it.each<[HashAlgo, string, string]>([
    ["sha256", "abc", "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"],
    ["sha256", "", "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"],
    ["sha1", "abc", "a9993e364706816aba3e25717850c26c9cd0d89d"],
    ["sha384", "abc", "cb00753f45a35e8bb5a03d699ac65007272c32ab0eded1631a8b605a43ff5bed8086072ba1e7cc2358baeca134c825a7"],
    [
      "sha512",
      "abc",
      "ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f",
    ],
    ["md5", "", "d41d8cd98f00b204e9800998ecf8427e"],
    ["md5", "abc", "900150983cd24fb0d6963f7d28e17f72"],
    ["sha3-256", "abc", "3a985da74fe225b2045c172d6bd390bd855f086e3e9d525b46bfe24511431532"],
    ["blake3", "", "af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262"],
    ["crc32", "123456789", "cbf43926"],
    ["crc32", "abc", "352441c2"],
    ["xxhash64", "", "ef46db3751d8e999"],
    ["xxhash64", "abc", "44bc2cf5ad770999"],
  ])("%s(%j)", async (algo, input, expected) => {
    expect(await hex(algo, input)).toBe(expected)
  })

  it("HMAC-SHA256 (RFC 4231 case 2)", async () => {
    expect(await hex("hmac-sha256", "what do ya want for nothing?", "Jefe")).toBe(
      "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843",
    )
  })

  it("hashes text as UTF-8", async () => {
    expect(await hex("sha256", "é")).toBe(await hex("sha256", new Uint8Array([0xc3, 0xa9])))
  })
})

describe("createHashSet", () => {
  it("gives the same digests fed in chunks as all at once", async () => {
    const data = new Uint8Array(100_000).map((_, i) => (i * 31) & 255)
    const algos: HashAlgo[] = ["sha256", "md5", "blake3", "crc32", "xxhash64", "sha3-256"]
    const set = await createHashSet(algos)
    for (let i = 0; i < data.length; i += 7_777) set.update(data.subarray(i, i + 7_777))
    const chunked = set.digest().map((r) => toHex(r.bytes))
    const whole = (await hashAll(algos, data)).map((r) => toHex(r.bytes))
    expect(chunked).toEqual(whole)
  })
})

describe("output", () => {
  it("writes base64", async () => {
    const [r] = await hashAll(["sha256"], "abc")
    expect(toBase64(r.bytes)).toBe("ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0=")
  })
})

describe("comparing", () => {
  const sha256abc = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
  async function matches(pasted: string) {
    const [r] = await hashAll(["sha256"], "abc")
    const expected = parseExpected(pasted)
    return expected ? matchesExpected(r.bytes, expected) : false
  }

  it.each([
    sha256abc,
    sha256abc.toUpperCase(),
    `  ${sha256abc}\n`,
    `${sha256abc}  ubuntu.iso`,
    `${sha256abc} *ubuntu.iso`,
    `SHA256 (ubuntu.iso) = ${sha256abc}`,
    `sha256:${sha256abc}`,
    sha256abc.match(/../g)!.join(":"),
    sha256abc.match(/.{8}/g)!.join(" "),
    "ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0=",
    "ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0",
    "sha256-ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0=",
  ])("matches %j", async (pasted) => {
    expect(await matches(pasted)).toBe(true)
  })

  it.each([sha256abc.slice(0, -1) + "e", "d41d8cd98f00b204e9800998ecf8427e", "ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa1="])(
    "doesn't match %j",
    async (pasted) => {
      expect(await matches(pasted)).toBe(false)
    },
  )

  it("ignores empty or junk input", () => {
    expect(parseExpected("   ")).toBeNull()
    expect(parseExpected("not a hash!")).toBeNull()
  })
})

describe("sameLengthAlgos", () => {
  const ids = (pasted: string, picked: HashAlgo[]) => sameLengthAlgos(parseExpected(pasted)!, picked).map((a) => a.id)

  it("names the unpicked algorithms of that length", () => {
    expect(ids("a".repeat(128), ["sha256"])).toEqual(["sha512"])
    expect(ids("a".repeat(64), ["sha256"])).toEqual(["sha3-256", "blake3"])
    expect(ids("ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0=", ["md5"])).toEqual(["sha256", "sha3-256", "blake3"])
    expect(ids("d41d8cd98f00b204e9800998ecf8427e", ["md5"])).toEqual([])
  })
})
