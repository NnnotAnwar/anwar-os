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
