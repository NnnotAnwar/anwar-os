// Cloudflare's SPF / DKIM / DMARC verdict for an incoming email.
//
// Email Routing checks the message before the Worker runs and prepends an
// Authentication-Results field ("mx.cloudflare.net; spf=pass …; dkim=pass
// header.d=…; dmarc=pass header.from=…"). Only that first field counts: a
// sender can put any Authentication-Results it likes further down, so a
// message whose first field is missing, unparsable or from another server is
// treated as unauthenticated (Cloudflare's guidance for Email Workers). The
// fields are read in order from the parsed message, never from
// message.headers, which joins repeated fields into one string.

export const CLOUDFLARE_AUTHSERV_ID = "mx.cloudflare.net"

export type AuthResult = { method: string; result: string; props: Record<string, string> }
export type AuthResults = { authservId: string; results: AuthResult[] }

/** RFC 5322 comments ("(…)", nested, with escapes) removed; quoted strings kept. */
export function stripComments(value: string): string {
  let out = ""
  let depth = 0
  let quoted = false
  for (let i = 0; i < value.length; i++) {
    const c = value[i]!
    if (quoted) {
      out += c
      if (c === "\\") out += value[++i] ?? ""
      else if (c === '"') quoted = false
      continue
    }
    if (depth > 0) {
      if (c === "\\") i++
      else if (c === "(") depth++
      else if (c === ")") depth--
      continue
    }
    if (c === "(") depth++
    else {
      if (c === '"') quoted = true
      out += c
    }
  }
  return out
}

/** One Authentication-Results field (RFC 8601): the authserv-id and each method's result and properties. */
export function parseAuthenticationResults(value: string): AuthResults | null {
  const parts = stripComments(value)
    .split(";")
    .map((p) => p.trim())
    .filter(Boolean)
  const head = parts.shift()
  const authservId = head?.split(/\s+/)[0]?.toLowerCase()
  if (!authservId) return null
  const results: AuthResult[] = []
  for (const part of parts) {
    const [first, ...rest] = part.split(/\s+/)
    const m = /^([a-z0-9_.-]+)(?:\/\d+)?=([a-z0-9_-]+)$/i.exec(first ?? "")
    if (!m) continue
    const props: Record<string, string> = {}
    for (const token of rest) {
      const p = /^([a-z0-9_-]+\.[a-z0-9_-]+)=(.+)$/i.exec(token)
      if (p) props[p[1]!.toLowerCase()] = p[2]!.replace(/^"|"$/g, "")
    }
    results.push({ method: m[1]!.toLowerCase(), result: m[2]!.toLowerCase(), props })
  }
  return { authservId, results }
}

/** Relaxed alignment: the From domain is `d` or a subdomain of it (and `d` isn't a bare TLD). */
function aligned(d: string | undefined, fromDomain: string) {
  const domain = d?.toLowerCase().replace(/\.$/, "")
  if (!domain || !domain.includes(".")) return false
  return fromDomain === domain || fromDomain.endsWith(`.${domain}`)
}

export type AuthVerdict = {
  /** Cloudflare's first Authentication-Results field was there and parsed. */
  trusted: boolean
  /** Its dmarc= result ("pass", "fail", "none", …); "mismatch" when it judged another From domain. */
  dmarc: string | null
  /** A passing DKIM signature of the From domain: proof of the sender even without a DMARC record. */
  dkimAligned: boolean
}

export function authVerdict(headers: readonly { key: string; value: string }[], fromAddress: string): AuthVerdict {
  const first = headers.find((h) => h.key.toLowerCase() === "authentication-results")
  const parsed = first ? parseAuthenticationResults(first.value) : null
  if (!parsed || parsed.authservId !== CLOUDFLARE_AUTHSERV_ID) return { trusted: false, dmarc: null, dkimAligned: false }

  const fromDomain = (fromAddress.split("@").pop() ?? "").toLowerCase()
  const dmarcResult = parsed.results.find((r) => r.method === "dmarc")
  const judged = dmarcResult?.props["header.from"]?.toLowerCase()
  const dmarc = dmarcResult ? (judged && judged !== fromDomain ? "mismatch" : dmarcResult.result) : null
  const dkimAligned = parsed.results.some(
    (r) => r.method === "dkim" && r.result === "pass" && aligned(r.props["header.d"] ?? r.props["header.i"]?.split("@").pop(), fromDomain),
  )
  return { trusted: true, dmarc, dkimAligned }
}

/** Accepted only with Cloudflare's own verdict, and DMARC passing (or an aligned DKIM pass). */
export function authenticated(v: AuthVerdict) {
  return v.trusted && (v.dmarc === "pass" || v.dkimAligned)
}
