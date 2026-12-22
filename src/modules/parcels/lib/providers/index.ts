import type { ParcelCarrier } from "../carriers"
import { ceskaPosta } from "./ceska-posta"
import { dhl } from "./dhl"
import { packeta } from "./packeta"
import type { Provider } from "./types"

// Carriers tracked automatically. PPL, DPD and GLS have no entry: their
// tracking APIs are for their business customers (a contract and its
// credentials), so their parcels are manual (the carrier's tracking link,
// Arrived / Picked up). A provider whose env var is unset is manual too.
export const providers: Partial<Record<ParcelCarrier, Provider>> = {
  ceska_posta: ceskaPosta,
  packeta,
  dhl,
}

/** The provider that tracks `carrier` with this env, or null (manual mode). */
export function providerFor(carrier: ParcelCarrier, env: Record<string, string | undefined> = process.env): Provider | null {
  const provider = providers[carrier]
  if (!provider) return null
  if (provider.envKey && !env[provider.envKey]?.trim()) return null
  return provider
}

/** Why a carrier is manual, for the parcel page. */
export function manualReason(carrier: ParcelCarrier): string {
  const provider = providers[carrier]
  if (provider?.envKey) return `Automatic tracking needs ${provider.envKey} on the server.`
  if (carrier === "other") return "Pick a carrier to get its tracking link."
  return "This carrier has no public tracking API: open its page to check."
}

export type { Provider, TrackResult, TrackEvent, Tracked, TrackFailure } from "./types"
