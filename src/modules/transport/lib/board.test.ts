import { describe, expect, it } from "vitest"
import { parseBoard } from "./board"
import { golemioConfig } from "./config"
import { fixtureBoard } from "./fixture"

const fetchedAt = new Date("2026-12-22T07:00:00Z")

// Shaped like Golemio's documented answer (GET /v2/pid/departureboards).
const departure = (over: Record<string, unknown> = {}) => ({
  arrival_timestamp: { predicted: "2026-12-22T07:04:20.000Z", scheduled: "2026-12-22T07:03:00.000Z", minutes: "4" },
  departure_timestamp: { predicted: "2026-12-22T07:04:20.000Z", scheduled: "2026-12-22T07:03:00.000Z", minutes: "4" },
  delay: { is_available: true, minutes: 1, seconds: 80 },
  last_stop: { name: "Hradčanská", id: "U163Z1P" },
  route: { short_name: "22", type: 0, is_night: false, is_regional: false, is_substitute_transport: false },
  stop: { id: "U360Z1P", platform_code: "A" },
  trip: { direction: null, headsign: "Bílá Hora", id: "22_1234_261222", is_at_stop: false, is_canceled: false, is_wheelchair_accessible: true, is_air_conditioned: true, short_name: null },
  ...over,
})

describe("parseBoard", () => {
  it("reads a departure", () => {
    const board = parseBoard({ stops: [], departures: [departure()], infotexts: [] }, fetchedAt)
    expect(board.departures).toEqual([
      {
        line: "22",
        mode: "tram",
        headsign: "Bílá Hora",
        stopId: "U360Z1P",
        platform: "A",
        at: "2026-12-22T07:04:20.000Z",
        scheduled: "2026-12-22T07:03:00.000Z",
        delay: 1,
        wheelchair: true,
        airCon: true,
        night: false,
        trip: "22_1234_261222",
      },
    ])
    expect(board.fetchedAt).toBe(fetchedAt.toISOString())
  })

  it("has no delay without live data, and unknown air conditioning stays unknown", () => {
    const [d] = parseBoard(
      { departures: [departure({ delay: { is_available: false, minutes: null, seconds: null }, trip: { headsign: "Lehovec", id: "x", is_air_conditioned: null } })] },
      fetchedAt,
    ).departures
    expect(d!.delay).toBeNull()
    expect(d!.airCon).toBeNull()
    expect(d!.wheelchair).toBe(false)
  })

  it("falls back to the timetable time when there is no prediction", () => {
    const [d] = parseBoard({ departures: [departure({ departure_timestamp: { predicted: null, scheduled: "2026-12-22T07:10:00.000Z" }, arrival_timestamp: null })] }, fetchedAt).departures
    expect(d!.at).toBe("2026-12-22T07:10:00.000Z")
  })

  it("skips cancelled trips and departures without a line or a time, keeps the rest sorted", () => {
    const board = parseBoard(
      {
        departures: [
          departure({ departure_timestamp: { predicted: "2026-12-22T07:09:00.000Z", scheduled: "2026-12-22T07:09:00.000Z" }, trip: { headsign: "Later", id: "b" } }),
          departure({ trip: { headsign: "Gone", id: "c", is_canceled: true } }),
          departure({ route: { short_name: null, type: 3 } }),
          departure({ departure_timestamp: null, arrival_timestamp: null }),
          departure({ trip: { headsign: "Sooner", id: "a" } }),
          "nonsense",
        ],
      },
      fetchedAt,
    )
    expect(board.departures.map((d) => d.headsign)).toEqual(["Sooner", "Later"])
  })

  it("maps route types to modes", () => {
    const board = parseBoard(
      {
        departures: [1, 3, 11, 2, 99].map((type, i) =>
          departure({ route: { short_name: String(i), type }, trip: { headsign: "x", id: String(i) }, departure_timestamp: { scheduled: `2026-12-22T07:0${i}:00.000Z` } }),
        ),
      },
      fetchedAt,
    )
    expect(board.departures.map((d) => d.mode)).toEqual(["metro", "bus", "trolleybus", "train", "other"])
  })

  it("keeps up to three notices, English first", () => {
    const board = parseBoard({ departures: [], infotexts: [{ text: "Výluka", text_en: "Track works" }, { text: "Jen česky", text_en: null }, { text: "" }] }, fetchedAt)
    expect(board.notices).toEqual(["Track works", "Jen česky"])
  })

  it("throws on a shape it doesn't know", () => {
    expect(() => parseBoard("not json", fetchedAt)).toThrow()
  })

  it("reads the development fixture like Golemio's answer", () => {
    const now = new Date("2026-12-22T07:00:00Z")
    const board = parseBoard(fixtureBoard(["U360Z1P"], now, { minutesAfter: 30, limit: 50 }), now)
    expect(board.departures.length).toBeGreaterThan(5)
    expect(new Set(board.departures.map((d) => d.line))).toEqual(new Set(["22", "12", "20"]))
    expect(board.notices).toHaveLength(1)
  })
})

describe("golemioConfig", () => {
  it("is off without a key", () => {
    expect(golemioConfig({})).toEqual({ apiKey: null, fixture: false, enabled: false })
    expect(golemioConfig({ GOLEMIO_API_KEY: "  " }).enabled).toBe(false)
  })

  it("is on with a key", () => {
    expect(golemioConfig({ GOLEMIO_API_KEY: " k " })).toEqual({ apiKey: "k", fixture: false, enabled: true })
  })

  it("never uses the fixture in production", () => {
    expect(golemioConfig({ GOLEMIO_FIXTURE: "1", NODE_ENV: "development" }).fixture).toBe(true)
    expect(golemioConfig({ GOLEMIO_FIXTURE: "1", NODE_ENV: "production" })).toEqual({ apiKey: null, fixture: false, enabled: false })
  })
})
