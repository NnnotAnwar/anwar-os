// ARES, the Czech register of economic subjects: one REST call per IČO.
// API: https://ares.gov.cz/ekonomicke-subjekty-v-be/rest (OpenAPI at /v3/api-docs).
// GET /ekonomicke-subjekty/{ico} answers JSON with CORS (Access-Control-Allow-Origin: *),
// 404 with kod "NENALEZENO" when no subject has that IČO, 400 for a malformed one.

import { LEGAL_FORMS } from "./czech-legal-forms"

export const ARES_API = "https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty"

/** The public ARES page for a subject, for a person to open. */
export function aresDetailUrl(ico: string): string {
  return `https://ares.gov.cz/ekonomicke-subjekty?ico=${ico}`
}

export type AresStatus = "active" | "liquidation" | "ceased"

export type AresCompany = {
  ico: string
  name: string
  legalForm: { code: string; cs: string | null; en: string | null } | null
  address: string | null
  dic: string | null
  /** Registered for VAT (DPH) right now. */
  vatPayer: boolean
  /** ISO dates, as ARES gives them. */
  established: string | null
  ceased: string | null
  status: AresStatus
  /** Has an active record in the insolvency register. */
  insolvency: boolean
}

type Raw = Record<string, unknown>

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null)
const obj = (v: unknown): Raw | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : null)

/** The name gets " v likvidaci" by law (§ 191 of the Civil Code) while a company is wound up. */
const LIQUIDATION = /\bv\s+likvidaci\b/i

export function parseAresSubject(json: unknown): AresCompany | null {
  const data = obj(json)
  const ico = str(data?.ico)
  const name = str(data?.obchodniJmeno)
  if (!data || !ico || !name) return null

  const formCode = str(data.pravniForma)
  const form = formCode ? LEGAL_FORMS[formCode] : undefined
  const seat = obj(data.sidlo)
  const delivery = obj(data.adresaDorucovaci)
  const address =
    str(seat?.textovaAdresa) ??
    ([delivery?.radekAdresy1, delivery?.radekAdresy2, delivery?.radekAdresy3].map(str).filter(Boolean).join(", ") || null)
  const registrations = obj(data.seznamRegistraci) ?? {}
  const ceased = str(data.datumZaniku)
  const primary = str(data.primarniZdroj)
  // A subject gone from its main register counts as ceased even without a date.
  const primaryState = primary ? str(registrations[`stavZdroje${primary.charAt(0).toUpperCase()}${primary.slice(1)}`]) : null

  return {
    ico,
    name: name.replace(/\s{2,}/g, " "),
    legalForm: formCode ? { code: formCode, cs: form?.cs ?? null, en: form?.en ?? null } : null,
    address,
    dic: str(data.dic),
    vatPayer: registrations.stavZdrojeDph === "AKTIVNI",
    established: str(data.datumVzniku),
    ceased,
    status: ceased || primaryState === "ZANIKLY" ? "ceased" : LIQUIDATION.test(name) ? "liquidation" : "active",
    insolvency: registrations.stavZdrojeIr === "AKTIVNI",
  }
}

export type AresLookup = { ok: true; company: AresCompany } | { ok: false; notFound: boolean; error: string }

/** Looks one IČO up. Only the 8-digit IČO goes to ARES. */
export async function lookupAres(ico: string, signal?: AbortSignal): Promise<AresLookup> {
  // A timeout and the caller's signal, combined by hand: AbortSignal.any is
  // missing from iOS before 17.4.
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, 15_000)
  const onAbort = () => controller.abort()
  signal?.addEventListener("abort", onAbort)
  let res: Response
  try {
    res = await fetch(`${ARES_API}/${ico}`, {
      headers: { Accept: "application/json" },
      signal: controller.signal,
      credentials: "omit",
      referrerPolicy: "no-referrer",
    })
  } catch (err) {
    if (signal?.aborted) throw err
    return {
      ok: false,
      notFound: false,
      error: timedOut ? "ARES took too long to answer. Try again." : "Couldn’t reach ARES. Check the connection and try again.",
    }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener("abort", onAbort)
  }
  if (res.status === 404) {
    return { ok: false, notFound: true, error: "ARES has no subject with this IČO. The checksum works, but nobody has this number." }
  }
  if (!res.ok) return { ok: false, notFound: false, error: `ARES answered with an error (${res.status}). Try again later.` }
  let json: unknown
  try {
    json = await res.json()
  } catch {
    return { ok: false, notFound: false, error: "ARES sent an answer that couldn’t be read. Try again later." }
  }
  const company = parseAresSubject(json)
  return company ? { ok: true, company } : { ok: false, notFound: false, error: "ARES sent an answer without a name. Open ARES to see the record." }
}
