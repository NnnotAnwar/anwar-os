// The Email Worker without Cloudflare: raw MIME in, a mocked fetch out.
// `pnpm test` runs it (vitest.config.mts includes infra/cloudflare).
import { describe, expect, it, vi } from "vitest"
import { ReplayCache, signatureHeaderNames, verifyRequest } from "@/lib/signed-request"
import { authenticated, authVerdict, parseAuthenticationResults, stripComments } from "./auth"
import { handleEmail, parseSenderList, type Env, type IncomingEmail } from "./index"
import type { Payload } from "./payload"

// Built from parts so secret scanners don't mistake it for a real key.
const SECRET = ["test", "inbox", "email", "secret", "0123456789abcdef"].join("-")
const OWNER = "owner@mail.example"
const env: Env = { INBOX_URL: "https://os.example/api/inbound/email", INBOUND_EMAIL_SECRET: SECRET, ALLOWED_SENDERS: `${OWNER}, other@mail.example` }
const NOW = Date.UTC(2026, 11, 22, 10, 0, 0)

const CF_PASS = "Authentication-Results: mx.cloudflare.net; dkim=pass header.d=mail.example header.s=s1 header.b=abc; dmarc=pass (p=REJECT sp=REJECT) header.from=mail.example; spf=pass (mx.cloudflare.net: domain of owner@mail.example designates 192.0.2.1 as permitted sender) smtp.mailfrom=owner@mail.example"

function mime({
  from = `Owner <${OWNER}>`,
  auth = [CF_PASS],
  subject = "Fwd: Invoice",
  extraHeaders = [] as string[],
  body = "Please pay this.",
  attachment = true,
} = {}) {
  const pdf = btoa("%PDF-1.7\nfake pdf\n")
  const lines = [
    ...auth,
    `From: ${from}`,
    ...extraHeaders,
    "To: inbox+task@os.example",
    `Subject: ${subject}`,
    "Message-ID: <abc123@mail.example>",
    "Date: Tue, 22 Dec 2026 10:00:00 +0000",
    "MIME-Version: 1.0",
    'Content-Type: multipart/mixed; boundary="b1"',
    "",
    "--b1",
    "Content-Type: text/plain; charset=utf-8",
    "",
    body,
    ...(attachment
      ? ["--b1", 'Content-Type: application/pdf; name="invoice.pdf"', 'Content-Disposition: attachment; filename="invoice.pdf"', "Content-Transfer-Encoding: base64", "", pdf]
      : []),
    "--b1--",
    "",
  ]
  return lines.join("\r\n")
}

function message(raw: string, rawSize = raw.length) {
  const setReject = vi.fn<(reason: string) => void>()
  const msg: IncomingEmail = {
    from: OWNER,
    to: "inbox+task@os.example",
    raw: new Response(raw).body!,
    rawSize,
    setReject,
  }
  return { msg, setReject }
}

function fetchAnswering(status: number) {
  return vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ ok: status < 300 }), { status }))
}

describe("handleEmail", () => {
  it("posts an allowed, authenticated email to anwar.os, signed the way the server checks", async () => {
    const send = fetchAnswering(200)
    const { msg, setReject } = message(mime())
    await expect(handleEmail(msg, env, { fetch: send, now: () => NOW })).resolves.toBe("delivered")
    expect(setReject).not.toHaveBeenCalled()
    expect(send).toHaveBeenCalledOnce()

    const [url, init] = send.mock.calls[0]!
    expect(String(url)).toBe(env.INBOX_URL)
    const body = init!.body as string
    const headers = new Headers(init!.headers)
    const verdict = verifyRequest({
      secret: SECRET,
      method: "POST",
      path: "/api/inbound/email",
      body,
      headers,
      names: signatureHeaderNames("x-inbox-email"),
      nowMs: NOW + 5_000,
      replay: new ReplayCache(),
    })
    expect(verdict).toEqual({ ok: true })
    // Tampering with the body breaks it.
    expect(verifyRequest({ secret: SECRET, method: "POST", path: "/api/inbound/email", body: body.replace("Please", "Plz"), headers, names: signatureHeaderNames("x-inbox-email"), nowMs: NOW })).toEqual({ ok: false, reason: "bad_signature" })

    const payload = JSON.parse(body) as Payload
    expect(payload).toMatchObject({
      v: 1,
      to: "inbox+task@os.example",
      from: { name: "Owner", address: OWNER },
      auth: { dmarc: "pass", dkimAligned: true },
      subject: "Fwd: Invoice",
      messageId: "<abc123@mail.example>",
      html: null,
    })
    expect(payload.text?.trim()).toBe("Please pay this.")
    expect(payload.attachments).toHaveLength(1)
    expect(payload.attachments[0]).toMatchObject({ filename: "invoice.pdf", mimeType: "application/pdf", related: false })
    expect(atob(payload.attachments[0]!.content)).toBe("%PDF-1.7\nfake pdf\n")
  })

  it("refuses senders that aren't on the list, without calling anwar.os", async () => {
    const send = fetchAnswering(200)
    const { msg, setReject } = message(mime({ from: "Stranger <someone@else.example>" }))
    await expect(handleEmail(msg, env, { fetch: send })).resolves.toBe("sender_not_allowed")
    expect(setReject).toHaveBeenCalledOnce()
    expect(send).not.toHaveBeenCalled()
  })

  it("refuses two From fields (one allowed, one not)", async () => {
    const send = fetchAnswering(200)
    const { msg } = message(mime({ extraHeaders: ["From: Stranger <someone@else.example>"] }))
    await expect(handleEmail(msg, env, { fetch: send })).resolves.toBe("sender_not_allowed")
    expect(send).not.toHaveBeenCalled()
  })

  it("refuses a forged From: DMARC failed", async () => {
    const send = fetchAnswering(200)
    const failed = "Authentication-Results: mx.cloudflare.net; dkim=none; dmarc=fail (p=NONE) header.from=mail.example; spf=softfail smtp.mailfrom=x@evil.example"
    const { msg, setReject } = message(mime({ auth: [failed] }))
    await expect(handleEmail(msg, env, { fetch: send })).resolves.toBe("not_authenticated")
    expect(setReject).toHaveBeenCalledOnce()
    expect(send).not.toHaveBeenCalled()
  })

  it("only trusts Cloudflare's own, first Authentication-Results field", async () => {
    const send = fetchAnswering(200)
    const failed = "Authentication-Results: mx.cloudflare.net; dmarc=fail header.from=mail.example"
    // The sender added a "pass" below Cloudflare's verdict…
    const { msg: below } = message(mime({ auth: [failed, CF_PASS] }))
    await expect(handleEmail(below, env, { fetch: send })).resolves.toBe("not_authenticated")
    // …or the message has no Cloudflare field on top at all.
    const fake = CF_PASS.replace("mx.cloudflare.net;", "mx.evil.example;")
    const { msg: other } = message(mime({ auth: [fake, CF_PASS] }))
    await expect(handleEmail(other, env, { fetch: send })).resolves.toBe("not_authenticated")
    const { msg: none } = message(mime({ auth: [] }))
    await expect(handleEmail(none, env, { fetch: send })).resolves.toBe("not_authenticated")
    expect(send).not.toHaveBeenCalled()
  })

  it("refuses messages over 10 MB before reading them", async () => {
    const send = fetchAnswering(200)
    const { msg, setReject } = message(mime(), 10 * 1024 * 1024 + 1)
    await expect(handleEmail(msg, env, { fetch: send })).resolves.toBe("too_large")
    expect(setReject).toHaveBeenCalledOnce()
    expect(send).not.toHaveBeenCalled()
  })

  it("bounces what anwar.os refuses for good, and retries what failed for now", async () => {
    const refused = message(mime())
    await expect(handleEmail(refused.msg, env, { fetch: fetchAnswering(403) })).resolves.toBe("refused")
    expect(refused.setReject).toHaveBeenCalledOnce()

    for (const status of [401, 404, 429, 500, 502]) {
      const temporary = message(mime())
      await expect(handleEmail(temporary.msg, env, { fetch: fetchAnswering(status) })).rejects.toThrow(String(status))
      expect(temporary.setReject).not.toHaveBeenCalled()
    }
    const offline = message(mime())
    const down = vi.fn<typeof fetch>(async () => {
      throw new TypeError("fetch failed")
    })
    await expect(handleEmail(offline.msg, env, { fetch: down })).rejects.toThrow("fetch failed")
    expect(offline.setReject).not.toHaveBeenCalled()
  })

  it("fails temporarily (no bounce) while it isn't configured", async () => {
    const { msg, setReject } = message(mime())
    await expect(handleEmail(msg, { ...env, INBOUND_EMAIL_SECRET: "short" }, { fetch: fetchAnswering(200) })).rejects.toThrow("not set")
    await expect(handleEmail(msg, { ...env, ALLOWED_SENDERS: "" }, { fetch: fetchAnswering(200) })).rejects.toThrow("not set")
    expect(setReject).not.toHaveBeenCalled()
  })

  it("sends the HTML body only when there is no plain text", async () => {
    const send = fetchAnswering(200)
    const raw = [
      CF_PASS,
      `From: ${OWNER}`,
      "Subject: Link",
      "MIME-Version: 1.0",
      "Content-Type: text/html; charset=utf-8",
      "",
      "<p>Look <a href='https://x.example/a'>here</a></p>",
      "",
    ].join("\r\n")
    const { msg } = message(raw)
    await handleEmail(msg, env, { fetch: send, now: () => NOW })
    const payload = JSON.parse(send.mock.calls[0]![1]!.body as string) as Payload
    expect(payload.text).toBeNull()
    expect(payload.html).toContain("<a href='https://x.example/a'>")
    expect(payload.messageId).toBeNull()
  })
})

describe("Authentication-Results", () => {
  it("parses methods and properties, ignoring comments", () => {
    expect(stripComments('a (b (c) d) e "(kept)"')).toBe('a  e "(kept)"')
    expect(parseAuthenticationResults(CF_PASS.replace(/^Authentication-Results: /, ""))).toEqual({
      authservId: "mx.cloudflare.net",
      results: [
        { method: "dkim", result: "pass", props: { "header.d": "mail.example", "header.s": "s1", "header.b": "abc" } },
        { method: "dmarc", result: "pass", props: { "header.from": "mail.example" } },
        { method: "spf", result: "pass", props: { "smtp.mailfrom": "owner@mail.example" } },
      ],
    })
    expect(parseAuthenticationResults("")).toBeNull()
  })

  it("accepts an aligned DKIM pass without DMARC, but not a stranger's signature or SPF alone", () => {
    const fields = (value: string) => [{ key: "authentication-results", value }]
    const noDmarc = authVerdict(fields("mx.cloudflare.net; dkim=pass header.d=mail.example; dmarc=none"), "me@sub.mail.example")
    expect(noDmarc).toEqual({ trusted: true, dmarc: "none", dkimAligned: true })
    expect(authenticated(noDmarc)).toBe(true)

    const stranger = authVerdict(fields("mx.cloudflare.net; dkim=pass header.d=evil.example; spf=pass; dmarc=none"), "me@mail.example")
    expect(authenticated(stranger)).toBe(false)
    const tld = authVerdict(fields("mx.cloudflare.net; dkim=pass header.d=example"), "me@mail.example")
    expect(tld.dkimAligned).toBe(false)
    // DMARC passed, but for another domain than the From.
    const other = authVerdict(fields("mx.cloudflare.net; dmarc=pass header.from=evil.example"), "me@mail.example")
    expect(other.dmarc).toBe("mismatch")
    expect(authenticated(other)).toBe(false)
  })

  it("reads the sender list", () => {
    expect(parseSenderList(" A@x.example; b@y.example ,junk")).toEqual(["a@x.example", "b@y.example"])
  })
})
