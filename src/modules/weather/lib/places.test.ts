import { describe, expect, it } from "vitest"
import { DEFAULT_PLACE, parsePlaces, placeInput, placeLabel } from "./places"

describe("parsePlaces", () => {
  it("reads Open-Meteo's geocoding results", () => {
    const json = {
      results: [
        { id: 1, name: "Brno", latitude: 49.19522, longitude: 16.60796, timezone: "Europe/Prague", country: "Czechia", admin1: "South Moravian" },
        { id: 2, name: "Prague", latitude: 50.088, longitude: 14.421, timezone: "Europe/Prague", country: "Czechia", admin1: "Prague" },
        { id: 3, name: "Nowhere", latitude: 0, longitude: 0 },
      ],
      generationtime_ms: 0.2,
    }
    expect(parsePlaces(json)).toEqual([
      { name: "Brno", region: "South Moravian, Czechia", latitude: 49.19522, longitude: 16.60796, timezone: "Europe/Prague" },
      { name: "Prague", region: "Czechia", latitude: 50.088, longitude: 14.421, timezone: "Europe/Prague" },
    ])
  })

  it("is empty when nothing matches, and throws on another shape", () => {
    expect(parsePlaces({ generationtime_ms: 0.1 })).toEqual([])
    expect(() => parsePlaces({ results: "nope" })).toThrow()
  })
})

describe("placeInput", () => {
  it("accepts the default and refuses a made-up zone or coordinates out of range", () => {
    expect(placeInput.parse(DEFAULT_PLACE)).toEqual(DEFAULT_PLACE)
    expect(placeInput.safeParse({ ...DEFAULT_PLACE, timezone: "Mars/Olympus" }).success).toBe(false)
    expect(placeInput.safeParse({ ...DEFAULT_PLACE, latitude: 91 }).success).toBe(false)
  })
})

describe("placeLabel", () => {
  it("adds the region when there is one", () => {
    expect(placeLabel(DEFAULT_PLACE)).toBe("Prague, Czechia")
    expect(placeLabel({ name: "Somewhere", region: "" })).toBe("Somewhere")
  })
})
