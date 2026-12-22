// Signs the Worker's request to anwar.os the way every signed internal API
// there is checked (src/lib/signed-request.ts), with Web Crypto:
//
//   canonical = `${timestamp}\n${nonce}\n${METHOD}\n${path + query}\n${body}`
//   signature = hex(HMAC-SHA256(secret, canonical))
//
// Headers x-inbox-email-timestamp (unix seconds), -nonce, -signature. anwar.os
// refuses requests more than 60 s off and any signature it has seen before.

export const HEADER_PREFIX = "x-inbox-email"

const encoder = new TextEncoder()

export function canonicalString(p: { timestamp: string; nonce: string; method: string; path: string; body: string }) {
  return `${p.timestamp}\n${p.nonce}\n${p.method.toUpperCase()}\n${p.path}\n${p.body}`
}

export async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(message)))
  return Array.from(signature, (b) => b.toString(16).padStart(2, "0")).join("")
}

export async function signedHeaders(
  secret: string,
  request: { method: string; path: string; body: string },
  nowMs = Date.now(),
  nonce = crypto.randomUUID().replaceAll("-", ""),
): Promise<Record<string, string>> {
  const timestamp = String(Math.floor(nowMs / 1000))
  const signature = await hmacHex(secret, canonicalString({ ...request, timestamp, nonce }))
  return {
    [`${HEADER_PREFIX}-timestamp`]: timestamp,
    [`${HEADER_PREFIX}-nonce`]: nonce,
    [`${HEADER_PREFIX}-signature`]: signature,
  }
}
