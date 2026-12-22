// Golemio (Prague open data, api.golemio.cz) needs a free API key the owner
// registers for (docs/DEPLOY.md, "Prague departures"). Environment, web only:
//
//   GOLEMIO_API_KEY   the key (sent as X-Access-Token); unset = departures are
//                     off: the Today tile hides, the page and osbot say how to
//                     switch them on, the brief has no departures line
//   GOLEMIO_FIXTURE   "1" in development only: made-up stops and departures
//                     (lib/fixture.ts) instead of Golemio, to work on the UI
//                     without a key. Ignored when NODE_ENV is "production".

export type GolemioConfig = { apiKey: string | null; fixture: boolean; enabled: boolean }

export function golemioConfig(env: Record<string, string | undefined> = process.env): GolemioConfig {
  const apiKey = env.GOLEMIO_API_KEY?.trim() || null
  const fixture = env.NODE_ENV !== "production" && env.GOLEMIO_FIXTURE?.trim() === "1"
  return { apiKey, fixture, enabled: fixture || apiKey !== null }
}

export const OFF_MESSAGE = "Departures are off: add GOLEMIO_API_KEY on the server."
