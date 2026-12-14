import { decodeTime } from "ulid"
import { describe, expect, it } from "vitest"
import {
  NANOID_ALPHABETS,
  ULID_RE,
  UUID4_RE,
  UUID7_RE,
  generateIds,
  hexToUlid,
  inspectId,
  nanoid,
  ulidToHex,
  type IdOptions,
} from "./ids"

const base: IdOptions = { kind: "uuid4", count: 5, uppercase: false, noHyphens: false, nanoLength: 21, nanoAlphabet: "url" }

describe("generateIds", () => {
  it("makes v4 UUIDs", () => {
    const ids = generateIds({ ...base, count: 50 })
    expect(ids).toHaveLength(50)
    for (const id of ids) expect(id).toMatch(UUID4_RE)
    expect(new Set(ids).size).toBe(50)
  })

  it("makes v7 UUIDs in time order", () => {
    const before = Date.now()
    const ids = generateIds({ ...base, kind: "uuid7", count: 100 })
    for (const id of ids) expect(id).toMatch(UUID7_RE)
    expect([...ids].sort()).toEqual(ids)
    const first = inspectId(ids[0])
    expect(first.ok && first.time).toBeGreaterThanOrEqual(before)
    expect(first.ok && first.time).toBeLessThanOrEqual(Date.now())
  })

  it("makes ULIDs in time order", () => {
    const ids = generateIds({ ...base, kind: "ulid", count: 100 })
    for (const id of ids) expect(id).toMatch(ULID_RE)
    expect([...ids].sort()).toEqual(ids)
    expect(new Set(ids).size).toBe(100)
  })

  it("applies uppercase and no hyphens to UUIDs", () => {
    const [id] = generateIds({ ...base, count: 1, uppercase: true, noHyphens: true })
    expect(id).toMatch(/^[0-9A-F]{12}4[0-9A-F]{3}[89AB][0-9A-F]{15}$/)
  })

  it("clamps the count to 1–100", () => {
    expect(generateIds({ ...base, count: 0 })).toHaveLength(1)
    expect(generateIds({ ...base, count: 500 })).toHaveLength(100)
  })

  it("makes short IDs from the chosen alphabet", () => {
    const ids = generateIds({ ...base, kind: "nanoid", count: 20, nanoLength: 10, nanoAlphabet: "lower" })
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]{10}$/)
    expect(generateIds({ ...base, kind: "nanoid", count: 1 })[0]).toMatch(/^[A-Za-z0-9_-]{21}$/)
  })
})

describe("nanoid", () => {
  it("throws away bytes past the alphabet instead of wrapping them", () => {
    // 36 characters → mask 63; 40 and 63 are rejected, 0 → "a", 35 → "9".
    const bytes = [40, 0, 63, 35]
    let i = 0
    const fake = (n: number) => Uint8Array.from({ length: n }, () => bytes[i++ % bytes.length])
    expect(nanoid(2, NANOID_ALPHABETS.lower, fake)).toBe("a9")
  })

  it("is roughly uniform", () => {
    const counts = new Map<string, number>()
    for (const ch of nanoid(36_000, NANOID_ALPHABETS.lower)) counts.set(ch, (counts.get(ch) ?? 0) + 1)
    expect(counts.size).toBe(36)
    for (const n of counts.values()) expect(n).toBeGreaterThan(800) // expected 1000 each
  })
})

describe("inspectId", () => {
  it("reads the RFC 9562 v7 example", () => {
    const r = inspectId("017F22E2-79B0-7CC3-98C4-DC0C0C07398F")
    expect(r).toMatchObject({ ok: true, format: "UUID", version: 7, variant: "RFC 9562", uuid: "017f22e2-79b0-7cc3-98c4-dc0c0c07398f" })
    expect(r.ok && new Date(r.time!).toISOString()).toBe("2022-02-22T19:22:22.000Z")
  })

  it("reads the RFC 9562 v1 and v6 examples", () => {
    const v1 = inspectId("C232AB00-9414-11EC-B3C8-9F6BDECED846")
    expect(v1).toMatchObject({ ok: true, version: 1, subMsTicks: 0 })
    expect(v1.ok && new Date(v1.time!).toISOString()).toBe("2022-02-22T19:22:22.000Z")
    const v6 = inspectId("1EC9414C-232A-6B00-B3C8-9F6BDECED846")
    expect(v6).toMatchObject({ ok: true, version: 6 })
    expect(v6.ok && v6.time).toBe(v1.ok && v1.time)
  })

  it("reads a v4 without a time", () => {
    const r = inspectId("{919108f7-52d1-4320-9bac-f847db4148a8}")
    expect(r).toMatchObject({ ok: true, version: 4, versionLabel: "Random" })
    expect(r.ok && r.time).toBeUndefined()
  })

  it("accepts urn:uuid: and no dashes", () => {
    expect(inspectId("urn:uuid:919108f752d143209bacf847db4148a8")).toMatchObject({ ok: true, version: 4 })
  })

  it("names nil, max and non-RFC variants", () => {
    expect(inspectId("00000000-0000-0000-0000-000000000000")).toMatchObject({ ok: true, special: "nil" })
    expect(inspectId("ffffffff-ffff-ffff-ffff-ffffffffffff")).toMatchObject({ ok: true, special: "max" })
    expect(inspectId("919108f7-52d1-4320-cbac-f847db4148a8")).toMatchObject({ ok: true, variant: "Microsoft (reserved)" })
  })

  it("reads a ULID's time", () => {
    const r = inspectId("01ARYZ6S41TSV4RRFFQ69G5FAV")
    expect(r).toMatchObject({ ok: true, format: "ULID", time: 1469918176385 })
    expect(r.ok && r.time).toBe(decodeTime("01ARYZ6S41TSV4RRFFQ69G5FAV"))
    expect(inspectId("01aryz6s41tsv4rrffq69g5fav")).toMatchObject({ ok: true, ulid: "01ARYZ6S41TSV4RRFFQ69G5FAV" })
  })

  it("gives a v7 UUID's ULID form and back", () => {
    const hex = "017f22e279b07cc398c4dc0c0c07398f"
    expect(ulidToHex(hexToUlid(hex))).toBe(hex)
    const r = inspectId("017F22E2-79B0-7CC3-98C4-DC0C0C07398F")
    const asUlid = inspectId(r.ok ? r.ulid! : "")
    expect(asUlid.ok && asUlid.time).toBe(r.ok && r.time)
  })

  it("rejects things that aren't IDs", () => {
    expect(inspectId("")).toMatchObject({ ok: false })
    expect(inspectId("hello")).toMatchObject({ ok: false })
    expect(inspectId("919108f7-52d1-4320-9bac-f847db4148a")).toMatchObject({ ok: false })
    expect(inspectId("919108f752d1-4320-9bac-f847db4148a8")).toMatchObject({ ok: false })
    expect(inspectId("81ARZ3NDEKTSV4RRFFQ69G5FAV")).toMatchObject({ ok: false })
    expect(inspectId("01ARZ3NDEKTSV4RRFFQ69G5FAU")).toMatchObject({ ok: false })
  })
})
