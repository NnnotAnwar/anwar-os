import "server-only"
import { internalApi, InternalApiError, parseInput } from "@/core/internal-api"
import { db } from "@/db"
import { clientIp, consumeRateLimit, type RateRule } from "@/lib/rate-limit"
import { signatureHeaderNames } from "@/lib/signed-request"
import { inboundEmailInput, receiveEmail } from "./email"

// /api/inbound/email: the Cloudflare Email Worker (infra/cloudflare/
// email-inbox) posts each email sent to inbox@<domain> here. Like the restore
// drill's API this is reachable from the internet (Cloudflare's network), so
// everything rests on the signature: the shared internal API factory with its
// own secret (INBOUND_EMAIL_SECRET, also a Worker secret) and x-inbox-email-*
// headers (HMAC-SHA256 over timestamp, nonce, method, path and body; 60 s
// window; each signature once). Off (404) without the secret. Acts as the
// site owner; all it can do is add an inbox item (and its attachments in
// Files). The sender allow-list and DMARC verdict are checked again in
// ./email.ts. docs/DEPLOY.md, "Email to Inbox".

export const INBOUND_EMAIL_HEADERS = signatureHeaderNames("x-inbox-email")

/** A 10 MB email as JSON: attachments in base64 (4/3) plus the text and HTML bodies. */
const MAX_BODY_BYTES = 20 * 1024 * 1024

/** Before the signature is checked: per client address (Cloudflare's, for the Worker). */
const PER_ADDRESS: RateRule = { window: 10 * 60, max: 30 }
/** After it: what even a leaked secret can add. */
const PER_HOUR: RateRule = { window: 60 * 60, max: 60 }

const emailRoute = internalApi({
  name: "inbound email",
  secretEnv: "INBOUND_EMAIL_SECRET",
  headers: INBOUND_EMAIL_HEADERS,
  maxBodyBytes: MAX_BODY_BYTES,
})

const receive = emailRoute(async ({ owner, body }) => {
  const hourly = await consumeRateLimit(db, "inbound-email:owner", PER_HOUR)
  if (!hourly.allowed) throw new InternalApiError(429, "rate_limited", "Too many emails this hour.")
  return receiveEmail(owner, parseInput(inboundEmailInput, body))
})

/** POST: one email (email.ts inboundEmailInput) → { id, duplicate, attachments, filedAs }. */
export async function inboundEmailPOST(request: Request): Promise<Response> {
  // Off: straight to the wrapper's 404, no database work for strangers.
  if (process.env.INBOUND_EMAIL_SECRET) {
    const decision = await consumeRateLimit(db, `inbound-email:ip:${clientIp(request.headers)}`, PER_ADDRESS)
    if (!decision.allowed) {
      return Response.json(
        { error: "rate_limited" },
        { status: 429, headers: { "Cache-Control": "no-store", "Retry-After": String(decision.retryAfter ?? 60) } },
      )
    }
  }
  return receive(request)
}
