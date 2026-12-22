// The carriers: names, their own tracking pages, and which one a tracking
// number belongs to. Pure and client-safe (the form detects as you type).
import { parcelCarriers, type ParcelCarrier } from "@/db/schema/parcels"

export { parcelCarriers, type ParcelCarrier }

export const carrierLabels: Record<ParcelCarrier, string> = {
  packeta: "Zásilkovna",
  ceska_posta: "Česká pošta",
  ppl: "PPL",
  dpd: "DPD",
  gls: "GLS",
  dhl: "DHL",
  other: "Other",
}

/** Longer names for the picker: "Zásilkovna (Packeta)". */
export const carrierHints: Record<ParcelCarrier, string> = {
  packeta: "Packeta, Z-BOX",
  ceska_posta: "Balíkovna too",
  ppl: "ParcelShop, ParcelBox",
  dpd: "Pickup points too",
  gls: "ParcelShops too",
  dhl: "Express, Paket",
  other: "Manual status",
}

/** Upper case, no spaces, dashes or dots: what's stored and sent to carriers. */
export function normalizeNumber(raw: string) {
  return raw.toUpperCase().replace(/[\s\-. ]/g, "")
}

export const NUMBER_SHAPE = /^[A-Z0-9]{4,40}$/

/** "Z 123 4567 890" for Packeta (its own grouping); others as they are. */
export function formatNumber(carrier: ParcelCarrier, number: string) {
  const packeta = /^Z(\d{3})(\d{4})(\d{3})$/.exec(number)
  if (carrier === "packeta" && packeta) return `Z ${packeta[1]} ${packeta[2]} ${packeta[3]}`
  return number
}

/** The carrier's own public tracking page for the number, or null ("other"). */
export function trackingUrl(carrier: ParcelCarrier, number: string): string | null {
  const n = encodeURIComponent(number)
  switch (carrier) {
    case "packeta":
      return `https://tracking.packeta.com/en/?id=${n}`
    case "ceska_posta":
      return `https://www.postaonline.cz/en/trackandtrace/-/zasilka/cislo?parcelNumbers=${n}`
    case "ppl":
      return `https://www.ppl.cz/vyhledat-zasilku?shipmentId=${n}`
    case "dpd":
      return `https://tracking.dpd.de/status/en_US/parcel/${n}`
    case "gls":
      return `https://gls-group.com/CZ/en/parcel-tracking?match=${n}`
    case "dhl":
      return `https://www.dhl.com/cz-en/home/tracking/tracking-parcel.html?submit=1&tracking-id=${n}`
    case "other":
      return null
  }
}

/** UPU S10 ("RR123456789CZ"): the ninth digit checks the first eight. */
export function isS10(number: string) {
  const m = /^[A-Z]{2}(\d{8})(\d)[A-Z]{2}$/.exec(number)
  if (!m) return false
  const weights = [8, 6, 4, 2, 3, 5, 9, 7]
  const sum = [...m[1]!].reduce((acc, d, i) => acc + Number(d) * weights[i]!, 0)
  const check = 11 - (sum % 11)
  return (check === 10 ? 0 : check === 11 ? 5 : check) === Number(m[2])
}

export type Detection = {
  carrier: ParcelCarrier
  /** False for a likely guess the owner should confirm (international post, 14 digits). */
  sure: boolean
}

/**
 * The carrier a normalised number belongs to, where its shape says so
 * reliably; null when it could be several (10, 11 or 12 bare digits are used
 * by PPL, GLS, DHL and Packeta alike): then the owner picks.
 */
export function detectCarrier(number: string): Detection | null {
  // Packeta: "Z" and its ten-digit packet id.
  if (/^Z\d{10}$/.test(number)) return { carrier: "packeta", sure: true }
  // Česká pošta's domestic numbers (DR… for parcels and Balíkovna): two letters, ten digits, a letter.
  if (/^[A-Z]{2}\d{10}[A-Z]$/.test(number)) return { carrier: "ceska_posta", sure: true }
  if (isS10(number)) {
    // Its own S10 items, and post from abroad, which Česká pošta delivers in Czechia.
    return { carrier: "ceska_posta", sure: number.endsWith("CZ") }
  }
  // DHL Paket / eCommerce piece codes.
  if (/^JJD\d{10,22}$/.test(number) || /^JVGL\d{10,22}$/.test(number) || /^00340434\d{12}$/.test(number)) return { carrier: "dhl", sure: true }
  // DPD's parcel numbers are fourteen digits.
  if (/^\d{14}$/.test(number)) return { carrier: "dpd", sure: false }
  return null
}
