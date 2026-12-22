import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// The bot's destinations, with module actions faked: what an "event" capture
// sends to the calendar and what the bot gets back, and that Undo deletes it.

const calls = vi.hoisted(() => [] as { module: string; name: string; input: unknown }[])

vi.mock("server-only", () => ({}))
vi.mock("@/core/auth", () => ({ requireViewer: vi.fn(async () => ({ timezone: "Europe/Prague" })) }))
vi.mock("@/modules/inbox/actions", () => ({ InboxInputError: class extends Error {} }))
vi.mock("@/modules/tasks/actions", () => ({ TaskInputError: class extends Error {} }))
vi.mock("@/modules/prices/actions", () => ({ PricesInputError: class extends Error {} }))
const watch = vi.hoisted(() => ({
  id: "22222222-2222-4222-8222-222222222222",
  title: "Sony WH-1000XM6",
  shop: "Alza",
  status: "ok",
  priceLabel: "7 990 Kč",
  availability: "in_stock",
  alertMode: "drop",
  targetLabel: null as string | null,
}))
vi.mock("@/core/module-actions", () => ({
  hasModule: vi.fn(async () => true),
  runModuleAction: vi.fn(async (module: string, name: string, input: unknown) => {
    calls.push({ module, name, input })
    if (module === "prices") {
      const { alertMode, targetMinor } = input as { alertMode: string; targetMinor: number | null }
      return { watch: { ...watch, alertMode, targetLabel: targetMinor ? "7 500 Kč" : null }, duplicate: false }
    }
    return name === "create" ? { id: "11111111-1111-4111-8111-111111111111" } : undefined
  }),
}))

const { capture, CaptureError, listCaptureTargets, undoCapture } = await import("./capture")

beforeEach(() => {
  calls.length = 0
  process.env.BETTER_AUTH_URL = "https://os.example"
  vi.useFakeTimers({ toFake: ["Date"] })
  // Saturday 19 Dec 2026, 10:00 in Prague.
  vi.setSystemTime(new Date("2026-12-19T09:00:00Z"))
})

afterEach(() => {
  vi.useRealTimers()
})

describe("event capture", () => {
  it("is offered as a destination", async () => {
    const { targets } = await listCaptureTargets()
    expect(targets.find((t) => t.kind === "event")).toEqual({ kind: "event", label: "Event", button: "Save as event", needsUrl: false })
  })

  it("reads the first line like the calendar's quick add, in the owner's zone", async () => {
    const result = await capture({ kind: "event", text: "Dentist tue 14-15:30\nBring the card" })
    expect(calls).toEqual([
      {
        module: "calendar",
        name: "create",
        input: {
          title: "Dentist",
          notes: "Bring the card",
          allDay: false,
          startDate: "2026-12-22",
          endDate: "2026-12-22",
          startTime: "14:00",
          endTime: "15:30",
          timezone: "Europe/Prague",
        },
      },
    ])
    expect(result).toEqual({
      kind: "event",
      id: "11111111-1111-4111-8111-111111111111",
      title: "Dentist",
      url: "https://os.example/app/calendar?event=11111111-1111-4111-8111-111111111111",
      duplicate: false,
      when: "Tue 22 Dec · 14:00–15:30",
    })
  })

  it("needs a name", async () => {
    await expect(capture({ kind: "event", text: "tomorrow 10:00" })).rejects.toBeInstanceOf(CaptureError)
    await expect(capture({ kind: "event", text: "  " })).rejects.toBeInstanceOf(CaptureError)
    expect(calls).toEqual([])
  })

  it("is undone through the calendar's delete", async () => {
    await undoCapture({ kind: "event", id: "11111111-1111-4111-8111-111111111111" })
    expect(calls).toEqual([{ module: "calendar", name: "delete", input: { id: "11111111-1111-4111-8111-111111111111" } }])
  })
})

describe("book and film capture", () => {
  it("are offered as destinations", async () => {
    const { targets } = await listCaptureTargets()
    expect(targets.filter((t) => t.kind === "book" || t.kind === "film")).toEqual([
      { kind: "book", label: "Book", button: "Save as book", needsUrl: false },
      { kind: "film", label: "Film", button: "Save as film", needsUrl: false },
    ])
  })

  it("save the first line as the title on the want list, keeping a link", async () => {
    const result = await capture({ kind: "film", text: "Inception https://www.csfd.cz/film/254156-pocatek/\nfrom Petr" })
    expect(calls).toEqual([
      { module: "media", name: "create", input: { kind: "film", title: "Inception", url: "https://www.csfd.cz/film/254156-pocatek/" } },
    ])
    expect(result).toEqual({
      kind: "film",
      id: "11111111-1111-4111-8111-111111111111",
      title: "Inception",
      url: "https://os.example/app/media/11111111-1111-4111-8111-111111111111",
      duplicate: false,
    })
  })

  it("need a title, not just a link", async () => {
    await capture({ kind: "book", text: "Dune" })
    expect(calls).toEqual([{ module: "media", name: "create", input: { kind: "book", title: "Dune", url: "" } }])
    calls.length = 0
    await expect(capture({ kind: "book", text: "https://openlibrary.org/works/OL893414W" })).rejects.toBeInstanceOf(CaptureError)
    expect(calls).toEqual([])
  })

  it("are undone through the media module's delete", async () => {
    await undoCapture({ kind: "book", id: "11111111-1111-4111-8111-111111111111" })
    expect(calls).toEqual([{ module: "media", name: "delete", input: { id: "11111111-1111-4111-8111-111111111111" } }])
  })
})

describe("price watch capture (🏷 Watch price, /watch)", () => {
  it("is offered for messages with a link", async () => {
    const { targets } = await listCaptureTargets()
    expect(targets.find((t) => t.kind === "price")).toEqual({ kind: "price", label: "Price watch", button: "🏷 Watch price", needsUrl: true })
  })

  it("watches the link, alerting on any drop, and says the price and the shop", async () => {
    const result = await capture({ kind: "price", text: "https://www.alza.cz/sony-wh-1000xm6-d123.htm", url: "https://www.alza.cz/sony-wh-1000xm6-d123.htm" })
    expect(calls).toEqual([
      { module: "prices", name: "create", input: { url: "https://www.alza.cz/sony-wh-1000xm6-d123.htm", alertMode: "drop", targetMinor: null } },
    ])
    expect(result).toEqual({
      kind: "price",
      id: watch.id,
      title: "Sony WH-1000XM6",
      url: `https://os.example/app/prices/${watch.id}`,
      duplicate: false,
      detail: "7 990 Kč · Alza",
    })
  })

  it("takes an amount after the link as the target price", async () => {
    const result = await capture({ kind: "price", text: "https://www.alza.cz/sony-d123.htm 7 500 Kč" })
    expect(calls[0]!.input).toEqual({ url: "https://www.alza.cz/sony-d123.htm", alertMode: "target", targetMinor: 750000 })
    expect(result.detail).toBe("7 990 Kč · Alza · alert at 7 500 Kč")
  })

  it("needs a link", async () => {
    await expect(capture({ kind: "price", text: "Sony headphones" })).rejects.toBeInstanceOf(CaptureError)
    expect(calls).toEqual([])
  })

  it("is undone through the prices module's delete", async () => {
    await undoCapture({ kind: "price", id: watch.id })
    expect(calls).toEqual([{ module: "prices", name: "delete", input: { id: watch.id } }])
  })
})
