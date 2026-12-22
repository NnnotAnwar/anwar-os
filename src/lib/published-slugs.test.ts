import { describe, expect, it, vi } from "vitest"
import {
  bumpPublishedSlugs,
  createPublishedSlugCheck,
  isSlugShaped,
  MISS_RECHECK_MS,
  PUBLISHED_SLUGS_TTL_MS,
  publicDetailPath,
  type PublicDetailKind,
} from "./published-slugs"

describe("publicDetailPath", () => {
  it("matches one segment under /projects and /writing", () => {
    expect(publicDetailPath("/projects/shiftella")).toEqual({ kind: "projects", slug: "shiftella" })
    expect(publicDetailPath("/writing/hello-world")).toEqual({ kind: "writing", slug: "hello-world" })
    expect(publicDetailPath("/writing/hello-world/")).toEqual({ kind: "writing", slug: "hello-world" })
  })

  it("leaves the lists, deeper paths and other routes alone", () => {
    expect(publicDetailPath("/projects")).toBeNull()
    expect(publicDetailPath("/projects/")).toBeNull()
    expect(publicDetailPath("/writing")).toBeNull()
    expect(publicDetailPath("/projects/shiftella/opengraph-image")).toBeNull()
    expect(publicDetailPath("/app/projects/123")).toBeNull()
    expect(publicDetailPath("/ideas/x")).toBeNull()
  })
})

describe("isSlugShaped", () => {
  it("accepts what the slug check constraints accept", () => {
    expect(isSlugShaped("a")).toBe(true)
    expect(isSlugShaped("anwar-os-2")).toBe(true)
    expect(isSlugShaped("a".repeat(80))).toBe(true)
  })

  it("refuses anything the database can't hold", () => {
    for (const slug of ["", "Shiftella", "a--b", "-a", "a-", "a_b", "a b", "ša", "a".repeat(81), "feed.xml"]) {
      expect(isSlugShaped(slug), slug).toBe(false)
    }
  })
})

function setup(initial: Record<PublicDetailKind, string[]>) {
  const data = { ...initial }
  let time = 1_000_000
  const load = vi.fn(async (kind: PublicDetailKind) => [...data[kind]])
  const check = createPublishedSlugCheck(load, () => time)
  return {
    data,
    load,
    check,
    advance: (ms: number) => {
      time += ms
    },
  }
}

describe("createPublishedSlugCheck", () => {
  it("answers from one read per kind while nothing changes", async () => {
    const { check, load } = setup({ projects: ["alpha"], writing: ["gamma"] })
    expect(await check("projects", "alpha")).toBe(true)
    expect(await check("projects", "alpha")).toBe(true)
    expect(await check("writing", "gamma")).toBe(true)
    expect(load).toHaveBeenCalledTimes(2)
  })

  it("keeps the kinds apart", async () => {
    const { check } = setup({ projects: ["alpha"], writing: ["gamma"] })
    expect(await check("writing", "alpha")).toBe(false)
    expect(await check("projects", "gamma")).toBe(false)
  })

  it("refuses malformed slugs without a read", async () => {
    const { check, load } = setup({ projects: ["alpha"], writing: [] })
    expect(await check("projects", "Alpha")).toBe(false)
    expect(await check("projects", "%E0%A4%A")).toBe(false)
    expect(load).not.toHaveBeenCalled()
  })

  it("decodes the path segment", async () => {
    const { check } = setup({ projects: ["alpha"], writing: [] })
    expect(await check("projects", "%61lpha")).toBe(true)
  })

  it("reads again on a miss, so a just-published page isn't turned away", async () => {
    const { check, data, advance } = setup({ projects: ["alpha"], writing: [] })
    expect(await check("projects", "beta")).toBe(false)
    data.projects.push("beta")
    advance(MISS_RECHECK_MS)
    expect(await check("projects", "beta")).toBe(true)
  })

  it("rechecks misses at most once a second", async () => {
    const { check, load, advance } = setup({ projects: ["alpha"], writing: [] })
    await check("projects", "nope-1")
    await check("projects", "nope-2")
    await check("projects", "nope-3")
    expect(load).toHaveBeenCalledTimes(1)
    advance(MISS_RECHECK_MS)
    await check("projects", "nope-4")
    expect(load).toHaveBeenCalledTimes(2)
  })

  it("reloads after a public write, so an unpublished page is a 404 at once", async () => {
    const { check, data } = setup({ projects: ["alpha"], writing: [] })
    expect(await check("projects", "alpha")).toBe(true)
    data.projects = []
    bumpPublishedSlugs()
    expect(await check("projects", "alpha")).toBe(false)
  })

  it("reloads after the TTL even without a signal", async () => {
    const { check, data, advance } = setup({ projects: ["alpha"], writing: [] })
    expect(await check("projects", "alpha")).toBe(true)
    data.projects = []
    advance(PUBLISHED_SLUGS_TTL_MS - 1)
    expect(await check("projects", "alpha")).toBe(true)
    advance(1)
    expect(await check("projects", "alpha")).toBe(false)
  })

  it("shares one read between concurrent checks", async () => {
    const { check, load } = setup({ projects: ["alpha"], writing: [] })
    expect(await Promise.all([check("projects", "alpha"), check("projects", "alpha")])).toEqual([true, true])
    expect(load).toHaveBeenCalledTimes(1)
  })

  it("doesn't reuse a read that started before a write", async () => {
    let release!: () => void
    const data = { projects: ["alpha"], writing: [] as string[] }
    const load = vi.fn(async (kind: PublicDetailKind) => {
      const snapshot = [...data[kind]]
      if (load.mock.calls.length === 1) await new Promise<void>((r) => (release = r))
      return snapshot
    })
    const check = createPublishedSlugCheck(load)
    const before = check("projects", "alpha")
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1))
    data.projects = []
    bumpPublishedSlugs()
    const after = check("projects", "alpha")
    release()
    expect(await before).toBe(true)
    expect(await after).toBe(false)
    expect(await check("projects", "alpha")).toBe(false)
  })

  it("answers null when the read fails, and tries again next time", async () => {
    const load = vi.fn<(kind: PublicDetailKind) => Promise<string[]>>()
    load.mockRejectedValueOnce(new Error("database down")).mockResolvedValue(["alpha"])
    const check = createPublishedSlugCheck(load)
    expect(await check("projects", "alpha")).toBeNull()
    expect(await check("projects", "alpha")).toBe(true)
  })
})
