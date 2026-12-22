import { describe, expect, it } from "vitest"
import { openMeteoUrl } from "./open-meteo"

describe("openMeteoUrl", () => {
  it("is the real API without an override", () => {
    expect(openMeteoUrl("forecast", undefined).href).toBe("https://api.open-meteo.com/v1/forecast")
    expect(openMeteoUrl("geocoding", "").href).toBe("https://geocoding-api.open-meteo.com/v1/search")
    expect(openMeteoUrl("airQuality", " ").href).toBe("https://air-quality-api.open-meteo.com/v1/air-quality")
  })

  it("sends every API to the override's origin, keeping its path", () => {
    const base = "http://127.0.0.1:3398"
    expect(openMeteoUrl("forecast", base).href).toBe(`${base}/v1/forecast`)
    expect(openMeteoUrl("geocoding", `${base}/`).href).toBe(`${base}/v1/search`)
    expect(openMeteoUrl("airQuality", base).href).toBe(`${base}/v1/air-quality`)
  })
})
