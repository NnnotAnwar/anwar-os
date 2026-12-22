# Email → Inbox (Cloudflare Email Worker)

Forward an email to `inbox@anwar-os.com` and it lands in the anwar.os Inbox
(source "📧 Email"). `inbox+task@`, `inbox+note@` and `inbox+idea@` file it
straight away as a task, note or idea.

```
sender ──SMTP──> Cloudflare Email Routing ──email()──> this Worker ──HTTPS, HMAC──> anwar.os /api/inbound/email
                 (SPF/DKIM/DMARC checked,                (size, allow-list,              (everything checked again,
                  Authentication-Results added)           DMARC, parse)                   item + Files)
```

Full setup, including the DNS side: `docs/DEPLOY.md`, "Email to Inbox".

## What the Worker does

1. Refuses (`setReject`, a permanent SMTP error) a message over **10 MB**.
2. Parses it with [postal-mime](https://github.com/postalsys/postal-mime)
   (MIT-0, no dependencies, made for Workers).
3. Refuses it unless it has exactly one `From:` address and that address is in
   `ALLOWED_SENDERS`.
4. Refuses it unless **Cloudflare's own** `Authentication-Results` field (the
   first one, `authserv-id` `mx.cloudflare.net`) says `dmarc=pass` for the From
   domain, or shows a passing DKIM signature of that domain. A forged `From:`
   fails here. Fields further down are ignored: a sender can write anything
   there.
5. Posts a compact JSON (subject, From, the verdict, plain text, the HTML only
   when there is no plain text, attachments in base64) to `INBOX_URL`, signed
   with `INBOUND_EMAIL_SECRET` (HMAC-SHA256 over timestamp, nonce, method, path
   and body: the scheme of `src/lib/signed-request.ts`).
6. anwar.os answers 400 / 403 / 413: refused for good (the sender gets a
   bounce). Anything else that isn't 2xx (401 while the secrets don't match,
   404 while the feature is off on the server, 429, 5xx, no connection): the
   Worker throws, Cloudflare tells the sending server to try again later.

It logs one line per message with the outcome only (`delivered`,
`rejected (sender_not_allowed)`, …), never addresses or content. Workers Logs
are off (`wrangler.toml`), since an email event's log entry carries the
envelope addresses; use `wrangler tail` to watch live.

## Configuration

| Name | Where | Value |
|---|---|---|
| `INBOX_URL` | `wrangler.toml` `[vars]` | `https://anwar-os.com/api/inbound/email` |
| `INBOUND_EMAIL_SECRET` | Worker secret | same as `INBOUND_EMAIL_SECRET` in the server's `infra/.env` (`openssl rand -hex 32`) |
| `ALLOWED_SENDERS` | Worker secret | your own addresses, comma-separated (same list as `INBOUND_EMAIL_ALLOWED_SENDERS` on the server) |

## Deploy

From the repo root, once: `pnpm install` (postal-mime is a root
devDependency; `wrangler.toml` points the bundler at it). Then:

```sh
cd infra/cloudflare/email-inbox
npx wrangler@4.171.1 login                       # once, opens the browser
npx wrangler@4.171.1 secret put INBOUND_EMAIL_SECRET
npx wrangler@4.171.1 secret put ALLOWED_SENDERS
npx wrangler@4.171.1 deploy
```

(`wrangler secret put` before the first deploy creates the Worker with an
empty script, which is fine.) Then route the address to it: Cloudflare
dashboard → anwar-os.com → Email → Email Routing → Routing rules → Create
address `inbox` → action **Send to a Worker** → `anwar-os-email-inbox`.

## Tests

`pnpm test` in the repo root runs `src/worker.test.ts` (vitest, raw MIME in,
`fetch` mocked), including a check that the Worker's signature passes the
server's own `verifyRequest`. The root `tsc` and ESLint cover these files too:
they only use Web APIs that are also in the DOM typings (`crypto.subtle`,
`ReadableStream`, `fetch`), and `index.ts` declares the few fields of
Cloudflare's `ForwardableEmailMessage` it uses instead of pulling in
`@cloudflare/workers-types`.
