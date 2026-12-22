// Where client.ts asks Open-Meteo. OPEN_METEO_URL, an origin (unset in
// production), sends all three APIs there instead, keeping their paths: `pnpm e2e` points
// it at a port nothing listens on, so the browser tests never call the real,
// rate-limited API (the weather shows its "unavailable" state), and a spec can
// start a fake there the way e2e/ops-server.spec.ts fakes ops-agent.

export const OPEN_METEO = {
  forecast: "https://api.open-meteo.com/v1/forecast",
  geocoding: "https://geocoding-api.open-meteo.com/v1/search",
  airQuality: "https://air-quality-api.open-meteo.com/v1/air-quality",
} as const

export function openMeteoUrl(api: keyof typeof OPEN_METEO, override = process.env.OPEN_METEO_URL): URL {
  const real = new URL(OPEN_METEO[api])
  const base = override?.trim()
  return base ? new URL(real.pathname, base) : real
}
