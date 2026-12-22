// Email → anwar.os Inbox: a Cloudflare Email Worker for inbox@<domain>.
//
// Email Routing hands every message sent to the address to `email()` below.
// It is refused (setReject: a permanent SMTP 5xx, so the sending server tells
// its user) unless:
//   1. it is at most 10 MB;
//   2. it has exactly one From address, and that address is on the
//      ALLOWED_SENDERS list (the owner's own addresses);
//   3. Cloudflare's own Authentication-Results field (the first one) says
//      DMARC passed for that From domain, or a DKIM signature of it passed,
//      so a forged From is refused.
// Then it is parsed (postal-mime) and posted as compact JSON to anwar.os
// (/api/inbound/email), signed with INBOUND_EMAIL_SECRET. anwar.os checks
// everything again. If anwar.os can't be reached or answers 5xx / 429 / 401,
// the Worker throws: Cloudflare answers the sending server with a temporary
// failure and it retries later. anwar.os stores each Message-ID once.
//
// Logs: one line per message with the outcome, never addresses or content.
// Setup: README.md here and docs/DEPLOY.md, "Email to Inbox".

import PostalMime from "postal-mime"
import { authenticated, authVerdict } from "./auth"
import { buildPayload, MAX_EMAIL_BYTES } from "./payload"
import { signedHeaders } from "./sign"

export type Env = {
  /** https://<domain>/api/inbound/email (wrangler.toml [vars]). */
  INBOX_URL: string
  /** Shared with anwar.os (INBOUND_EMAIL_SECRET there). A Worker secret. */
  INBOUND_EMAIL_SECRET: string
  /** The owner's addresses, comma-separated. A Worker secret, so it stays out of the repo. */
  ALLOWED_SENDERS: string
}

/** The parts of Cloudflare's ForwardableEmailMessage this Worker uses. */
export type IncomingEmail = {
  readonly from: string
  readonly to: string
  readonly raw: ReadableStream<Uint8Array>
  readonly rawSize: number
  setReject(reason: string): void
}

export type Outcome = "delivered" | "too_large" | "sender_not_allowed" | "not_authenticated" | "refused"

const MIN_SECRET_LENGTH = 32
const ADDRESS = /^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$/

export function parseSenderList(value: string | undefined): string[] {
  return (value ?? "")
    .split(/[\s,;]+/)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => ADDRESS.test(s))
}

function reject(message: IncomingEmail, outcome: Outcome, reason: string): Outcome {
  console.log(`inbox-email: rejected (${outcome})`)
  message.setReject(reason)
  return outcome
}

export async function handleEmail(
  message: IncomingEmail,
  env: Env,
  deps: { fetch?: typeof fetch; now?: () => number } = {},
): Promise<Outcome> {
  const { fetch: send = fetch, now = Date.now } = deps
  const secret = env.INBOUND_EMAIL_SECRET ?? ""
  const allowed = parseSenderList(env.ALLOWED_SENDERS)
  // Misconfigured: fail temporarily, so the mail is retried once it's fixed.
  if (!env.INBOX_URL || secret.length < MIN_SECRET_LENGTH || !allowed.length) {
    throw new Error("inbox-email: INBOX_URL, INBOUND_EMAIL_SECRET or ALLOWED_SENDERS is not set")
  }

  if (message.rawSize > MAX_EMAIL_BYTES) return reject(message, "too_large", "Message too large: the limit is 10 MB.")

  const email = await PostalMime.parse(message.raw, { attachmentEncoding: "base64", maxNestingDepth: 50, maxPartCount: 500 })
  const fromFields = email.headers.filter((h) => h.key === "from").length
  const from = email.from && !email.from.group ? email.from : null
  if (fromFields !== 1 || !from?.address || !allowed.includes(from.address.trim().toLowerCase())) {
    return reject(message, "sender_not_allowed", "This address only accepts mail from its owner.")
  }

  const auth = authVerdict(email.headers, from.address)
  if (!authenticated(auth)) {
    return reject(message, "not_authenticated", "Sender authentication (DMARC) failed.")
  }

  const body = JSON.stringify(buildPayload(email, { to: message.to, size: message.rawSize }, from, auth))
  const url = new URL(env.INBOX_URL)
  const headers = await signedHeaders(secret, { method: "POST", path: url.pathname + url.search, body }, now())
  const response = await send(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body })

  if (response.ok) {
    console.log("inbox-email: delivered")
    return "delivered"
  }
  // anwar.os said no for good (not the owner's, failed checks, too big, malformed).
  if ([400, 403, 413, 422].includes(response.status)) {
    return reject(message, "refused", `Refused by the inbox (${response.status}).`)
  }
  // 401 (secrets don't match yet), 404 (feature off), 429, 5xx, …: try again later.
  console.log(`inbox-email: temporary failure (${response.status})`)
  throw new Error(`inbox-email: anwar.os answered ${response.status}`)
}

const worker = {
  async email(message: IncomingEmail, env: Env): Promise<void> {
    await handleEmail(message, env)
  },
}

export default worker
