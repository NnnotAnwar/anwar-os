import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// The bot's destinations, with module actions faked: what an "event" capture
// sends to the calendar and what the bot gets back, and that Undo deletes it.

const calls = vi.hoisted(() => [] as { module: string; name: string; input: unknown }[])

vi.mock("server-only", () => ({}))
vi.mock("@/core/auth", () => ({ requireViewer: vi.fn(async () => ({ timezone: "Europe/Prague" })) }))
vi.mock("@/modules/inbox/actions", () => ({ InboxInputError: class extends Error {} }))
vi.mock("@/modules/tasks/actions", () => ({ TaskInputError: class extends Error {} }))
vi.mock("@/core/module-actions", () => ({
  hasModule: vi.fn(async () => true),
  runModuleAction: vi.fn(async (module: string, name: string, input: unknown) => {
    calls.push({ module, name, input })
    if (name === "quickAdd") return { id: "22222222-2222-4222-8222-222222222222", title: "Drill", name: "Petr Novák" }
    if (name === "addFromText") {
      const parcel = { id: "22222222-2222-4222-8222-222222222222", title: "Headphones", carrierLabel: "Zásilkovna", statusLabel: "On the way" }
      return { parcel, duplicate: false }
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

describe("lent and borrowed capture", () => {
  it("are offered as destinations", async () => {
    const { targets } = await listCaptureTargets()
    expect(targets.filter((t) => t.kind === "lent" || t.kind === "borrowed")).toEqual([
      { kind: "lent", label: "Lent", button: "🤝 Lent", needsUrl: false },
      { kind: "borrowed", label: "Borrowed", button: "↩ Borrowed", needsUrl: false },
    ])
  })

  it("hand the whole line (a voice transcript too) to the loans module's quick add", async () => {
    const result = await capture({ kind: "lent", text: "дал Пете дрель" })
    expect(calls).toEqual([{ module: "loans", name: "quickAdd", input: { direction: "lent", text: "дал Пете дрель" } }])
    expect(result).toEqual({
      kind: "lent",
      id: "22222222-2222-4222-8222-222222222222",
      title: "Drill → Petr Novák",
      url: "https://os.example/app/loans/22222222-2222-4222-8222-222222222222",
      duplicate: false,
    })
    const borrowed = await capture({ kind: "borrowed", text: "Anna 500 czk" })
    expect(borrowed.title).toBe("Drill ← Petr Novák")
  })

  it("need some text, and are undone through the loans module's delete", async () => {
    await expect(capture({ kind: "lent", text: " " })).rejects.toBeInstanceOf(CaptureError)
    await undoCapture({ kind: "lent", id: "22222222-2222-4222-8222-222222222222" })
    expect(calls).toEqual([{ module: "loans", name: "delete", input: { id: "22222222-2222-4222-8222-222222222222" } }])
  })
})

describe("parcel capture", () => {
  it("is offered only for messages with something like a tracking number in them", async () => {
    const { targets } = await listCaptureTargets()
    const parcel = targets.find((t) => t.kind === "parcel")!
    expect(parcel).toMatchObject({ kind: "parcel", label: "Parcel", button: "Save as parcel", needsUrl: false })
    const re = new RegExp(parcel.pattern!, "i")
    expect(re.test("Z 123 4567 890 Headphones")).toBe(true)
    expect(re.test("Buy milk")).toBe(false)
  })

  it("hands the text to the parcels module and shows title, carrier and status", async () => {
    const result = await capture({ kind: "parcel", text: "Z 123 4567 890 Headphones" })
    expect(calls).toEqual([{ module: "parcels", name: "addFromText", input: { text: "Z 123 4567 890 Headphones" } }])
    expect(result).toEqual({
      kind: "parcel",
      id: "22222222-2222-4222-8222-222222222222",
      title: "Headphones · Zásilkovna · On the way",
      url: "https://os.example/app/parcels/22222222-2222-4222-8222-222222222222",
      duplicate: false,
    })
  })

  it("is undone through the parcels module's delete", async () => {
    await undoCapture({ kind: "parcel", id: "22222222-2222-4222-8222-222222222222" })
    expect(calls).toEqual([{ module: "parcels", name: "delete", input: { id: "22222222-2222-4222-8222-222222222222" } }])
  })
})
