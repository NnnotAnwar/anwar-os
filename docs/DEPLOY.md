# Deploying anwar.os

From "order the server" to "`https://anwar-os.com` is live with a tested backup".
Architecture background: [ARCHITECTURE.md §3](ARCHITECTURE.md#3-infrastructure).

| | |
|---|---|
| Server | Hetzner Cloud **CAX21** (arm64, 4 vCPU / 8 GB), Ubuntu 24.04, Falkenstein or Nuremberg |
| Domain | `anwar-os.com` (DNS at the registrar; steps below use Vercel DNS — adapt if it lives elsewhere) |
| Files + backups | Hetzner Object Storage, same location as the server |
| Images | `ghcr.io/nnnotanwar/anwar-os-{web,migrate,bot-expenses,bot-osbot,ops-agent}:<sha>`, linux/arm64 + linux/amd64 |

## What's in the repo

| Path | Role |
|---|---|
| `Dockerfile` | `runner` target: Next.js standalone server (~75 MB compressed). `migrator` target: runs `pnpm db:migrate` / `pnpm owner:create` |
| `infra/compose.prod.yml` | `web`, `db`, `migrate` (one-shot), `bot-expenses` + `bot-osbot` (profile `bots`), `ops-agent` (profile `ops`) |
| `services/ops-agent/` | the control panel's Docker agent (Go, stdlib only, ~7 MB image) |
| `infra/edge/` | the **shared edge**: one Caddy for every project on the server (`compose.yml`, `Caddyfile` with the security-header snippet, site templates `sites/*.caddy.tmpl`) |
| `infra/.env.example` | every variable, documented. The real `.env` lives only on the server |
| `infra/bootstrap.sh` | hardens a fresh Ubuntu 24.04 (idempotent) |
| `infra/deploy.sh` | deploy / rollback / status on the server |
| `infra/ci-gate.sh` | SSH forced command for the CI key |
| `infra/backup/` | `backup.sh`, `restore.sh`, `drill.sh` (the restore drill), systemd service + timer |
| `.github/workflows/deploy.yml` | build multi-arch images (web, migrate, both bots) → GHCR → `deploy.sh <sha>` over SSH |
| `.github/workflows/infra.yml` | shellcheck + compose + Caddy config validation (edge + rendered sites) |
| `.github/workflows/uptime.yml`, `infra/uptime/check.sh` | external uptime checks every 10 min, Telegram on down/back (§19) |
| `.github/workflows/restore-drill.yml` | the monthly restore drill: newest backup → throwaway Postgres → checks → Ops → Server (§11) |
| `infra/cloudflare/email-inbox/` | the Cloudflare Email Worker behind `inbox@anwar-os.com` (Email to Inbox, §23); deployed from your laptop with wrangler, not by `deploy.sh` |

On the server everything lives in a checkout of this repo at `/opt/anwar-os/repo`
(public repo, cloned over HTTPS, no credentials). `deploy.sh` checks out the exact
commit it deploys, so the compose file, site template and `db/init` always match the
images. Run compose commands from `/opt/anwar-os/repo/infra`; this alias helps:

```sh
echo "alias dc='docker compose -f /opt/anwar-os/repo/infra/compose.prod.yml --env-file /opt/anwar-os/repo/infra/.env'" >> ~/.bash_aliases
echo "alias edge='docker compose -f /opt/anwar-os/repo/infra/edge/compose.yml --env-file /opt/edge/.env'" >> ~/.bash_aliases
```

### One server, several projects

The server is laid out to host more than anwar.os (next up: Shiftella, formerly Planuj Směny).
Ports 80/443 belong to the **edge** stack (`infra/edge/compose.yml`, compose
project `edge`): a single Caddy that gets certificates for every domain on the
server. Projects never publish ports. Each one:

- joins the external Docker network `edge` and gives its web container an alias
  (`anwar-os-web`), so names never clash between projects;
- writes its own site file to `/opt/edge/sites/<project>.caddy` and reloads
  Caddy (anwar.os: `deploy.sh` renders `infra/edge/sites/anwar-os.caddy.tmpl`);
- keeps its database and other services on its own internal network.

| On the server | What |
|---|---|
| `/opt/edge/.env` | `ACME_EMAIL` (Let's Encrypt account for all sites) |
| `/opt/edge/sites/*.caddy` | one file per project, written by that project's deploy |
| `/srv/sites/<project>/` | static builds served by the edge Caddy |
| `/opt/anwar-os/` | this project (repo checkout, `.env`, deploy history) |

Memory: the limits (`mem_limit:` per service) are ceilings, not reservations.
anwar.os is capped at ~4.5 GB (web 1.5 GB, db 1.5 GB, each bot 256 MB, ops-agent,
`migrate` only while deploying), Caddy 256 MB. Real use is far lower: on the
current CAX11 (4 GB + 2 GB swap) the whole server idles around 1 GB with both
bots on, and a static SPA like Shiftella adds nothing. Move to a CAX21 (Rescale,
"CPU and RAM only") when that changes.

---

## 1. Before you start (on your laptop)

1. **SSH key** for yourself, if you don't have one: `ssh-keygen -t ed25519`.
2. **age key pair for backups** (`brew install age`):
   ```sh
   age-keygen -o ~/anwar-os-backup.key     # prints "Public key: age1..."
   ```
   Store `anwar-os-backup.key` in your password manager **and** somewhere offline
   (printed, or a USB stick). Without it the backups are unreadable. Only the
   public `age1...` line goes on the server.
3. A **separate SSH key for CI** (step 9): `ssh-keygen -t ed25519 -f ~/.ssh/anwar-os-ci -C github-actions-deploy -N ""`.

## 2. Order the server

Hetzner Cloud console → your project → **Add server**:

- Location: **Falkenstein (fsn1)** or **Nuremberg (nbg1)**. Use the same one for
  Object Storage.
- Image: **Ubuntu 24.04**. Type: **Arm64 (Ampere) → CAX21**.
- Networking: public IPv4 + IPv6.
- SSH key: add your **personal** public key (bootstrap copies it to the `deploy` user).
- Optional: Hetzner **Backups** (+20 %, whole-disk snapshots; complements, doesn't
  replace, the database backups) and a Hetzner **Firewall** allowing only TCP 22,
  80, 443 and UDP 443 (defense in depth on top of ufw).
- Name: `anwar-os`.

Note the IPv4 and IPv6 addresses (`<IPV4>`, `<IPV6>`; for IPv6 use the `::1`
address of the assigned /64).

## 3. DNS records (Vercel)

The domain was bought at Vercel, so its nameservers are Vercel's. Add the records
in the Vercel dashboard → **Domains → anwar-os.com → DNS Records**, or with the
CLI:

| Name | Type | Value | TTL |
|---|---|---|---|
| `@` (apex) | A | `<IPV4>` | 60 at first, later 3600 |
| `@` | AAAA | `<IPV6>` | same |
| `www` | A | `<IPV4>` | same |
| `www` | AAAA | `<IPV6>` | same |
| `@` | CAA | `0 issue "letsencrypt.org"` | optional, limits who may issue certs |

```sh
vercel dns add anwar-os.com @ A <IPV4>
vercel dns add anwar-os.com @ AAAA <IPV6>
vercel dns add anwar-os.com www A <IPV4>
vercel dns add anwar-os.com www AAAA <IPV6>
vercel dns add anwar-os.com @ CAA '0 issue "letsencrypt.org"'
```

- If the domain is attached to a Vercel **project**, remove it there first
  (Project → Settings → Domains); otherwise Vercel keeps serving its own default
  A/ALIAS/CNAME records (`76.76.21.21`, `cname.vercel-dns.com`) for the apex/www.
  Delete any such records so only the ones above remain.
- Keep the MX/TXT records if you use the domain for email.
- `www` is redirected to the apex by Caddy (it needs its own certificate, hence its
  own records).
- Check from your laptop before the first start: `dig +short anwar-os.com A`,
  `dig +short www.anwar-os.com AAAA` must return the server's addresses.

## 4. Bootstrap the server

```sh
scp infra/bootstrap.sh root@<IPV4>:
ssh root@<IPV4> 'bash bootstrap.sh'            # uses root's authorized_keys
# or pass a key explicitly: bash bootstrap.sh "ssh-ed25519 AAAA... you@laptop"
```

It creates the `deploy` user (sudo without password — it has no password — and in
the `docker` group), disables root login and password auth, lets only the users in
`SSH_ALLOW_USERS` log in (default `deploy`; on a box that also hosts Shiftella run it
as `SSH_ALLOW_USERS="deploy shiftella-deploy" bash bootstrap.sh`), turns off SSH TCP
and socket forwarding (no tunnels), enables ufw (22 rate
limited, 80, 443/tcp, 443/udp), unattended security upgrades (reboots at 04:30 when
needed), fail2ban for sshd, Docker Engine + compose plugin from Docker's apt repo
(arm64 or amd64), timezone Europe/Prague, swap if RAM < 4 GB (not on a CAX21),
installs `age`, `rclone`, `git`, clones the repo to `/opt/anwar-os/repo`, and
prepares the shared edge: the `edge` Docker network, `/opt/edge` (with `.env`
from the example), `/opt/edge/sites` and `/srv/sites`.

**Before closing the root session**, open a new terminal and check
`ssh deploy@<IPV4>` works. Re-running the script is safe.

Docker publishes ports through its own iptables rules, bypassing ufw. That's fine
here (only the edge Caddy publishes 80/443), but never add `ports:` to `db` or other
services; keep them on the internal network.

## 5. Object Storage

Hetzner Cloud console → **Object Storage**, same location as the server:

1. Create two **private** buckets, e.g. `anwar-os-files` (app files, phase 4) and
   `anwar-os-backups`. (One bucket also works: backups then go under
   `BACKUP_PREFIX`, default `postgres/`.)
2. **Security → S3 credentials → Generate**. Note the access key and secret
   (shown once). Hetzner credentials are project-wide; for a hard separation keep
   backups in a different Hetzner project with its own key and set
   `BACKUP_S3_ACCESS_KEY_ID` / `BACKUP_S3_SECRET_ACCESS_KEY`.
3. Endpoint: `https://fsn1.your-objectstorage.com` (or `nbg1`), region `fsn1`.
4. **CORS on the files bucket** (after `.env` is filled, step 6). Browsers upload
   straight to the bucket with a presigned PUT, so without a CORS rule every
   upload fails at the preflight (403). Allow only the site's origin:
   ```sh
   cd /opt/anwar-os/repo/infra
   get() { grep -E "^$1=" .env | tail -1 | cut -d= -f2-; }
   printf '{"CORSRules":[{"AllowedOrigins":["https://%s"],"AllowedMethods":["PUT","GET","HEAD"],"AllowedHeaders":["*"],"ExposeHeaders":["ETag"],"MaxAgeSeconds":3600}]}' "$(get DOMAIN)" > /tmp/cors.json
   docker run --rm -v /tmp/cors.json:/cors.json:ro \
     -e AWS_ACCESS_KEY_ID="$(get S3_ACCESS_KEY_ID)" -e AWS_SECRET_ACCESS_KEY="$(get S3_SECRET_ACCESS_KEY)" \
     -e AWS_DEFAULT_REGION="$(get S3_REGION)" amazon/aws-cli:2.22.35 --endpoint-url "$(get S3_ENDPOINT)" \
     s3api put-bucket-cors --bucket "$(get S3_BUCKET)" --cors-configuration file:///cors.json
   rm /tmp/cors.json
   ```
   (aws-cli 2.22: newer versions send CRC checksums Hetzner doesn't accept.)
   Check: a preflight with `Origin: https://anwar-os.com` must answer 200.

## 6. Configure `.env`

```sh
ssh deploy@<IPV4>
cd /opt/anwar-os/repo/infra
cp .env.example .env && chmod 600 .env
nano .env
```

First the edge (once per server, shared by every project):

```sh
nano /opt/edge/.env        # ACME_EMAIL=you@example.com
```

Then anwar.os. Fill in (`.env.example` explains each one): `DOMAIN=anwar-os.com`,
`POSTGRES_PASSWORD` and `OS_APP_PASSWORD` (`openssl rand -hex 32`),
`BETTER_AUTH_SECRET` (`openssl rand -base64 32`), the `S3_*` values,
`BACKUP_S3_BUCKET`, `BACKUP_AGE_RECIPIENT` (the `age1...` public key). Leave the bot
section for later. Save a copy of the finished file in your password manager.

`.env` belongs to `deploy` with mode 600. `deploy` is root-equivalent anyway (docker
group), so this is the "root-only" secret file from the architecture in practice;
the backup timer reads it as root.

## 7. First deploy

Images must exist in GHCR first: merge to `main` (or run the **Deploy** workflow
manually) and wait for the "Publish multi-arch tags" job. The deploy job is skipped
until the `DEPLOY_*` secrets exist (step 9).

**Registry access.** GHCR packages start private. Either make the three packages
public (GitHub → your profile → Packages → each package → Package settings →
Change visibility; the code is public anyway), or log the server in once with a
classic PAT that has only `read:packages`:

```sh
echo <PAT> | docker login ghcr.io -u NnnotAnwar --password-stdin   # as deploy
```

Then, as `deploy`:

```sh
/opt/anwar-os/repo/infra/deploy.sh <full commit sha from main>
```

This starts Postgres (creating `os_app` via `db/init/01-roles.sh` on the empty
volume), runs migrations, starts `web` and waits for `/api/health`, then writes
`/opt/edge/sites/anwar-os.caddy`, starts the edge Caddy if it isn't running and
reloads it. Caddy requests certificates for `anwar-os.com` and `www.anwar-os.com`
(watch with `edge logs -f caddy`). Open `https://anwar-os.com`.

## 8. First owner

Sign-up is disabled; create the owner with the migrate image (it has the full
toolchain and `MIGRATION_DATABASE_URL`):

```sh
cd /opt/anwar-os/repo/infra
docker compose -f compose.prod.yml run --rm migrate pnpm owner:create you@example.com
# prompts for a password (min 12 chars)
```

Sign in at `https://anwar-os.com/login`, then in **Settings → Sign-in methods**:
set up two-factor (store the backup codes), and add a passkey on each device you
use (a passkey sign-in counts as two factors, so it skips the code). Optionally
connect Google (see "Google sign-in" below). Phase 2 is done when `/app` works with
2FA and a backup has been restored (step 11).

### Google sign-in (optional)

Google can sign the owner in only after the Google account was connected in
Settings while signed in; it never creates a user and never matches accounts by
email. With 2FA on, the code is still asked after Google. Leave
`GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` empty to hide Google entirely.

In [Google Cloud Console](https://console.cloud.google.com/):

1. Create (or pick) a project, e.g. `anwar-os`.
2. **APIs & Services → OAuth consent screen** (Google Auth Platform → Branding):
   app name `anwar.os`, support email, authorized domain `anwar-os.com`,
   developer contact. **Audience:** External. Scopes: only `openid`, `email`,
   `profile` (the defaults; no verification needed). While the app is in
   *Testing*, add your Google address under **Test users**; or press
   **Publish app** (basic scopes publish without review).
3. **Credentials → Create credentials → OAuth client ID → Web application**,
   name `anwar.os web`:
   - Authorized JavaScript origins: `https://anwar-os.com`
   - Authorized redirect URIs: `https://anwar-os.com/api/auth/callback/google`
   - (for local testing, a second client with `http://localhost:3000` and
     `http://localhost:3000/api/auth/callback/google`)
4. Copy the client ID and secret into `infra/.env` as `GOOGLE_CLIENT_ID` and
   `GOOGLE_CLIENT_SECRET`, save them in your password manager, redeploy.
5. Sign in, **Settings → Sign-in methods → Google → Connect** (needs a sign-in
   from the last hour; otherwise "Confirm it's you" first). The Google account's
   email must be verified; it may differ from the owner email.

To revoke: Settings → Disconnect, and/or delete the client in Cloud Console.

### Search engines (optional)

The public site already serves what crawlers need: `/robots.txt` (everything
public allowed; `/app`, `/login`, `/api` disallowed), `/sitemap.xml` (every
public page, case study and note with its last change), a canonical URL, Open
Graph image and JSON-LD on each page. To see it in Google Search Console and
Bing Webmaster Tools, prove you own the site with the HTML-tag method:

1. [Google Search Console](https://search.google.com/search-console) → **Add
   property** → **URL prefix** `https://anwar-os.com/` → **HTML tag**. Copy only
   the `content="…"` value of the `google-site-verification` meta tag.
2. Put it in `infra/.env` as `GOOGLE_SITE_VERIFICATION=<token>` and recreate web
   (`dc up -d web`, or `deploy.sh <current sha>`). The variable is read at
   request time; no rebuild needed. Check:
   `curl -s https://anwar-os.com/ | grep -o '<meta name="google-site-verification"[^>]*>'`.
3. Back in Search Console press **Verify**, then **Sitemaps** → submit
   `https://anwar-os.com/sitemap.xml`. Keep the variable set: Google re-checks.
4. Bing (optional): [Bing Webmaster Tools](https://www.bing.com/webmasters) →
   add the site (or import it from Search Console, which needs no tag), or
   choose **HTML Meta Tag** and put the `msvalidate.01` content value in
   `BING_SITE_VERIFICATION`, recreate web, verify, submit the same sitemap.
5. Seznam (optional): Seznam Webmaster (the console that issued the built-in
   `seznam-wmt` meta tag, `src/lib/site.ts`, so ownership is already proven):
   check the site is listed there and add `https://anwar-os.com/sitemap.xml`
   where it offers sitemaps. Seznam's robot also finds the sitemap through the
   `Sitemap:` line in `/robots.txt`.

A DNS TXT record (Search Console's **Domain** property) works too and needs no
variable; it also covers `www`. Structured data can be checked with Google's
[Rich Results Test](https://search.google.com/test/rich-results) or the
[Schema Markup Validator](https://validator.schema.org/).

### IndexNow (Bing, Seznam, Yandex, Naver…)

Google crawls on its own schedule from the sitemap; Bing and Seznam find new
pages much sooner when they're told. [IndexNow](https://www.indexnow.org/documentation)
is that message: one POST to `https://api.indexnow.org/indexnow` is shared with
every participating engine (Bing, Seznam, Yandex, Naver, Yep, …), so Seznam
needs no separate call. anwar.os sends it by itself:

- **After every deploy** (`infra/deploy.sh`, right after the health check and
  the Caddy reload): the sitemap URLs that are new, changed (their lastmod
  moved) or gone since the last accepted submission. The first deploy sends
  every sitemap URL, `/tools/*` included. Pages that only change with the code
  (tools, forms) are sent once, when they first appear, not after every deploy.
  The deploy log shows a line `indexnow: 200 {"status":"ok",…}` (or
  `"skipped"`, `"reason":"unchanged"`); a failure is a WARNING and never fails
  the deploy.
- **A few minutes after public content changes**: publishing, unpublishing or
  editing a note, project, idea, the CV, /now or a public link, from the app,
  MCP, the API, the bots or the assistant. Saves are batched: one submission 2
  minutes after the last save (at most 10 minutes after the first).

How it fits together (`src/lib/indexnow.ts`, `src/modules/ops/indexnow.ts`):

- **Key**: a public 32-hex key, committed as `INDEXNOW_KEY` and served as
  `https://anwar-os.com/ec15848a8983c68f452d02217e45aaef.txt`
  (`public/<key>.txt`, plain text, 200; it skips `src/proxy.ts`; Caddy passes
  it through). IndexNow keys are public by design: the file only proves the
  submitter controls the host. Check:
  `curl -si https://anwar-os.com/ec15848a8983c68f452d02217e45aaef.txt`.
- **Record**: `ops_indexnow_urls` keeps every URL IndexNow accepted with the
  lastmod it had; `ops_indexnow_runs` the last 20 submissions. A refused
  submission (400/403/422, no answer) leaves the record alone, so the next run
  sends the same URLs again; a 429 pauses submissions for an hour.
- **Trigger**: the signed internal `POST /api/internal/indexnow/sync` (404 at
  Caddy, like every `/api/internal/*`). deploy.sh calls it from inside the web
  container (`docker compose exec web node -e …`), web itself after content
  changes; both sign with a key derived from `BETTER_AUTH_SECRET`, so there is
  nothing to configure.
- **Only in production on the real host**: `NODE_ENV=production` and
  `BETTER_AUTH_URL=https://anwar-os.com`. Dev, tests, CI and e2e never submit.
  `INDEXNOW=off` in web's environment switches it off there too.
- **Where to see it**: **Ops → Server → Search engines**: the last submission
  (when, after a deploy or a content change, how many URLs, IndexNow's answer
  or the error) and how many URLs IndexNow knows. Bing Webmaster Tools →
  **IndexNow** lists what arrived.

One-time, by hand (IndexNow tells the engines about URLs; the webmaster tools
are where you see what they did with them):

1. **Bing Webmaster Tools**: add the site (steps above; **Import** from Google
   Search Console is the quickest), then **Sitemaps** → submit
   `https://anwar-os.com/sitemap.xml`.
2. **Seznam Webmaster** (step 5 above): check the site is there and add the
   same sitemap.
3. After the next deploy, check Ops → Server → Search engines shows `200` or
   `202` (202 = key check pending; it turns into 200 on later submissions).

`/robots.txt` already ends with `Sitemap: https://anwar-os.com/sitemap.xml`
(`src/app/robots.ts`), so every engine can find the sitemap without being told.

## 9. Automatic deploys from GitHub

1. On the server, add the CI key with a forced command, so it can only run
   `deploy.sh` for commits already on `main` (never get a shell):
   ```sh
   echo 'command="/opt/anwar-os/repo/infra/ci-gate.sh",restrict ssh-ed25519 AAAA...(contents of anwar-os-ci.pub) github-actions-deploy' >> ~/.ssh/authorized_keys
   ```
2. Repository → Settings → Secrets and variables → Actions, **repository** secrets
   (not environment secrets: the plan job checks for them):
   - `DEPLOY_HOST` = `<IPV4>` (or `anwar-os.com`)
   - `DEPLOY_USER` = `deploy`
   - `DEPLOY_SSH_KEY` = contents of `~/.ssh/anwar-os-ci` (private key)
   - `DEPLOY_KNOWN_HOSTS` = output of `ssh-keyscan -t ed25519 <IPV4>`, after
     checking the fingerprint matches `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`
     on the server (without it, CI trusts the host key on first use and warns)
   - optional `DEPLOY_PORT` if SSH isn't on 22
3. Variables: `PUBLIC_URL` = `https://anwar-os.com` (enables the post-deploy smoke test).
4. Optional: Settings → Environments → `production` → required reviewers, if you
   want to approve each deploy.

From now on every push to `main` builds `web`, `migrate` and `bot-expenses` for
arm64 + amd64 on native runners, tags them `:<sha>` and `:latest`, and runs
`deploy.sh <sha>`:

1. `git checkout <sha>` (must be on `origin/main`), set `WEB_TAG` (and
   `BOT_EXPENSES_TAG` if bots are on) in `.env`, pull images.
2. `docker compose run --rm migrate`. If it fails, web is never touched.
3. Recreate `web`, wait for its healthcheck (`/api/health` = Postgres reachable).
   If it doesn't become healthy, the previous commit and image are restored.
4. Render the site file into `/opt/edge/sites`, reload the edge Caddy (a
   rejected config keeps the previous file and fails the deploy), record the sha in `infra/.deploy-history`, then deploy the bot.

The images carry no secrets and no environment; one image runs anywhere.

## 10. Backups

Install the nightly timer (03:15 Prague time, ±15 min) as `deploy`:

```sh
cd /opt/anwar-os/repo
sudo install -m 644 infra/backup/anwar-os-backup.service infra/backup/anwar-os-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now anwar-os-backup.timer
sudo systemctl start anwar-os-backup.service        # run one now
journalctl -u anwar-os-backup.service -n 30         # "backup OK: ..."
```

What it does: `pg_dump --format=custom` inside the `db` container, streamed through
`age` (no plaintext on disk) to `/var/backups/anwar-os/` (2 newest kept locally),
uploaded with rclone to `s3://<BACKUP_S3_BUCKET>/postgres/daily/`. The first backup
of each ISO week and month is also copied to `weekly/` and `monthly/`. Retention:
7 daily, 4 weekly, 6 monthly (`BACKUP_KEEP_*`).

Every run also writes its outcome to `/var/backups/anwar-os-status/`
(`BACKUP_STATUS_DIR`): `last.json` (latest run, `ok` or `failed` with the step
that failed) and `last-success.json` (time, file, size, whether it reached
off-site storage). Mode 644, no secrets; ops-agent reads them for **Ops →
Server** and osbot alerts when the last run failed or the last good one is
older than 26 h (§19).

Optional but recommended: create a free check at healthchecks.io (daily period,
2 h grace) and put its URL in `BACKUP_PING_URL`, so you hear about a backup that
silently stopped, even with the server down (§19 has the steps).

**Storage Box instead of Object Storage:** order a Storage Box, create a
sub-account with SSH key login, put the private key at `/root/.ssh/storagebox`, and
set `BACKUP_TARGET=sftp` plus the `BACKUP_SFTP_*` variables in `.env`. Everything
else is the same (rclone speaks both).

Not in the database backup: `.env` and `/opt/edge/.env` (password manager), Caddy's certificates
(re-issued automatically), container images (rebuilt by CI), and app files in
Object Storage (phase 4; enable bucket versioning or a second sync then).

## 11. Restore drill (monthly, automatic)

Untested backups don't count. On the 2nd of every month (and whenever you press
**Actions → Restore drill → Run workflow**) GitHub Actions restores the newest
nightly backup into a throwaway Postgres on its runner and checks it
(`.github/workflows/restore-drill.yml` → `infra/backup/drill.sh`):

| Check | Passes when |
|---|---|
| restore | the file decrypts and `pg_restore --exit-on-error` succeeds |
| migrations | the backup's applied migrations are the repo's journal, in order (newer ones in the repo are fine: deployed after the backup) |
| rls | every `public` table has RLS on, and policies wherever `os_app` has access |
| rows | `auth.user` isn't empty, and no table with ≥ 20 rows (nor the total) fell below half of the last good drill |
| migrate | the repo's newer migrations apply on top |
| test-db | `pnpm test:db` (the RLS suite) passes against the restored copy |

The result lands in **Ops → Server → Restore drill** ("1 Dec, OK, 2 min 14 s,
1,234 rows", with the run log), and osbot alerts (kind **Restore drill**) when
a drill fails or none has passed for 35 days. Production is never touched:
the runner's Postgres is a container of its own, the app only hands out a
15-minute read link to one encrypted file, and the drill's only write is its
report.

**Where the keys live.** The backups' private key stays offline with you, as
before. The drill has its **own** age key: its public half is a second
recipient of every backup (`BACKUP_AGE_RECIPIENT` takes several), its private
half is a GitHub secret. Remove it from `BACKUP_AGE_RECIPIENT` to revoke it
(backups made after that can't be read with it). GitHub never holds a storage
key: web signs the download link with its own S3 key. The repository is
public, so the run log shows only check names and results; the details go to
the app.

**Set it up once:**

1. On your laptop: `age-keygen -o anwar-os-drill.key` (prints `Public key: age1…`).
2. On the server, `infra/.env`: append that public key to
   `BACKUP_AGE_RECIPIENT` (space-separated, after yours), and add
   `RESTORE_DRILL_SECRET=` the output of `openssl rand -hex 32`. Then
   `deploy.sh <current sha>` so web picks the secret up (the backup timer reads
   `.env` on every run).
3. GitHub → the repository → **Settings → Secrets and variables → Actions**:
   secrets `DRILL_AGE_IDENTITY` = the whole content of `anwar-os-drill.key`,
   `RESTORE_DRILL_SECRET` = the same value as on the server; variable
   `PUBLIC_URL` = `https://anwar-os.com` (already there for the deploy).
   Then delete the key file from the laptop (`shred -u anwar-os-drill.key`;
   the password manager can keep a copy).
4. Wait for the next nightly backup (03:15): older backups weren't encrypted to
   the drill key. Then **Actions → Restore drill → Run workflow** once and
   look at Ops → Server.

Without the secrets the workflow says what is missing and does nothing. If
backups don't go to object storage (`BACKUP_TARGET=sftp`) the app can't hand
out a link; run the drill from a laptop with a downloaded file instead.

**By hand** (anywhere with Docker, age, jq, curl and python3; nothing is reported):

```sh
infra/backup/drill.sh --file b.dump.age -i ~/anwar-os-backup.key --migrate   # a downloaded backup
infra/backup/drill.sh --self-test     # builds a fake backup from the repo's migrations and drills it
```

### Manual restore drill on the server

The old by-hand drill still works. It restores into a scratch database next to
production and never touches the live one:

```sh
scp ~/anwar-os-backup.key deploy@<IPV4>:/tmp/k     # from the laptop
ssh deploy@<IPV4>
sudo /opt/anwar-os/repo/infra/backup/restore.sh -i /tmp/k latest
# downloads daily/<newest>, decrypts, pg_restore into anwar_os_restore,
# prints every table with its row count, drops the scratch database
shred -u /tmp/k
```

Check the row counts look right (`auth.user` has your owner, notes are there).
`restore.sh -i /tmp/k weekly/anwar_os-2026-W47.dump.age` restores a specific file;
a local path works too.

Laptop variant (keeps the private key off the server):

```sh
export RCLONE_CONFIG_HOS_TYPE=s3 RCLONE_CONFIG_HOS_PROVIDER=Other \
  RCLONE_CONFIG_HOS_ENDPOINT=https://fsn1.your-objectstorage.com \
  RCLONE_CONFIG_HOS_ACCESS_KEY_ID=... RCLONE_CONFIG_HOS_SECRET_ACCESS_KEY=...
rclone lsf hos:anwar-os-backups/postgres/daily/
rclone copyto hos:anwar-os-backups/postgres/daily/<file> ./b.age
docker run -d --name restore-test -e POSTGRES_PASSWORD=x postgres:17-alpine
sleep 5
# --no-owner/--no-acl: the app roles don't exist in this throwaway cluster
age -d -i ~/anwar-os-backup.key b.age \
  | docker exec -i restore-test pg_restore -U postgres -d postgres --create --no-owner --no-acl
docker exec restore-test psql -U postgres -d anwar_os -c 'select count(*) from auth."user"'
docker rm -f restore-test && rm b.age
```

### Real restore (data loss, bad migration)

```sh
sudo /opt/anwar-os/repo/infra/backup/restore.sh -i /tmp/k --into-live latest
```

Stops `web` (and the bot), saves an encrypted safety dump of the current database
to `/var/backups/anwar-os/pre-restore-*.dump.age`, drops and recreates `anwar_os`
from the backup (including database-level grants), re-applies the bot's role
password, starts everything and waits for health.

### Rebuild the server from scratch

New server → steps 2–6 (restore `.env` and `/opt/edge/.env` from the password manager, update DNS if the
IP changed) → `deploy.sh <sha>` (creates an empty, migrated database) →
`restore.sh --into-live latest` → install the backup timer. Caddy gets new
certificates on its own.

## 12. Rollback

- **Automatic:** a deploy whose `web` container fails its healthcheck restores the
  previous commit and image itself; the workflow run goes red.
- **Previous release:** `ssh deploy@<IPV4> /opt/anwar-os/repo/infra/deploy.sh rollback`
  (the sha before the current one in `.deploy-history`).
- **Any earlier release:** `deploy.sh <sha>`, or GitHub → Actions → Deploy →
  **Run workflow** with `sha` set (skips the build, redeploys that image; works from
  the phone).
- `deploy.sh status` shows the deployed commit, tags, containers and last deploys.

Migrations are **not** rolled back. Keep them expand/contract (add first, drop in a
later release), so the previous image works against the newer schema. If a
migration destroyed data, restore the pre-deploy backup (`--into-live`) and then
deploy the previous sha.

## 13. Expense bot

The expense bot (@anwarexpensesbot, `bots/expenses/README.md`) is a Telegram front-end
for **Budget**: every expense it saves is an ordinary Budget transaction in the default
account, and its summaries, history and CSV read Budget. It has no database access while
running: it calls web's internal API (`/api/internal/budget-bot/*`, HMAC-signed with its
own secret, never reachable through Caddy) over the stack's internal network, as the site
owner. It only serves the owner's Telegram account.

### Set up

1. In `infra/.env` on the server:
   ```sh
   BOT_EXPENSES_TOKEN=<token from @BotFather>        # unchanged if the bot already runs
   BOT_EXPENSES_API_SECRET=$(openssl rand -hex 32)    # paste the value, not the command
   BOT_EXPENSES_OWNER_ID=<your Telegram user id>      # optional when OSBOT_OWNER_CHAT_ID is set
   COMPOSE_PROFILES=bots                              # (,ops if the control panel runs)
   ```
   Only one process may poll a token: stop any older copy of the bot first.
2. `./deploy.sh <current sha>`. web comes first (migration 0027/0028: the
   `budget_transactions.import_key` column, `budget_bot_heartbeats`, and the Bots
   registry entry switching to the `budget-bot` heartbeat) and restarts with
   `BOT_EXPENSES_API_SECRET` (the Budget API is off without it). Then deploy.sh
   starts `bot-expenses` and waits for its healthcheck, which turns healthy only after web
   accepted its first signed heartbeat. With the token set but the secret or owner id
   missing, deploy.sh skips the bot and the previous container keeps running unchanged.
3. Check: send `250 food test` to the bot, see it in **Budget**, delete it with Undo.
   **Bots** shows the expense bot alive with its version.

A bot that fails its healthcheck is rolled back to its previous tag; web stays on the new
release.

Rotating the secret: change `BOT_EXPENSES_API_SECRET`, `deploy.sh <current sha>` (web and
bot restart together). It is separate from `OSBOT_API_SECRET`: neither bot can call the
other's API.

**The old database.** Before it became a Budget front-end the bot wrote to its own schema
`bot_expenses` with its own login role. Its rows were copied into Budget once (each
carries `budget_transactions.import_key` = `bot-expenses:<id>`), and migration 0053
dropped the schema and the role. `BOT_EXPENSES_DB_PASSWORD` in an older `.env` is unused
and can be deleted.

## 14. Connect osbot

osbot is your own bot for the platform (`bots/osbot/README.md`): quick capture
(forward anything → Inbox, task, note, link, idea; voice messages via ElevenLabs, §20),
`/ask` the AI assistant (§20),
`/today`, calendar reminders
("⏰ Dentist in 30 min · 14:00") and new-feedback alerts. It only ever answers
your chat. It has no database access: it calls web's internal API
(`/api/internal/osbot/*`, HMAC-signed, never reachable through Caddy) over the
stack's internal network.

1. **Create the bot.** In Telegram, open @BotFather → `/newbot` → pick a name
   ("anwar.os") and a username ending in `bot`. Copy the token. Optional, in the
   same chat: `/setprivacy` → Disable is *not* needed (it's a private chat);
   `/setjoingroups` → Disable, so nobody can add it to groups.
2. **Find your chat id.** Send your new bot any message, then on your laptop:
   ```sh
   curl -s "https://api.telegram.org/bot<token>/getUpdates" | grep -o '"chat":{"id":[0-9-]*'
   ```
   The number is `OSBOT_OWNER_CHAT_ID` (for a private chat it equals your user
   id). Do this before step 4: once osbot polls, `getUpdates` returns nothing
   for you.
3. **Configure** in `infra/.env` on the server:
   ```sh
   OSBOT_TOKEN=<token>
   OSBOT_OWNER_CHAT_ID=<chat id>
   OSBOT_API_SECRET=$(openssl rand -hex 32)   # paste the value, not the command
   COMPOSE_PROFILES=bots
   ```
4. `deploy.sh <current sha>`. web restarts with `OSBOT_API_SECRET` (the internal
   API is off without it), then `bot-osbot` starts and deploy.sh waits for its
   healthcheck, which turns healthy only after web accepted its first signed
   heartbeat: token, secret, network and owner account all work.
5. Check: send `/today` to the bot. **Settings → Telegram** in the app shows
   "Connected" with the last heartbeat.
6. **Inline mode** (once): in @BotFather send `/setinline`, pick the bot and set
   the placeholder to `Search anwar.os…`. Then `@<bot username> coffee` in any
   chat lists your links, published notes, public projects, `/cv`, `/now`,
   private notes (sent as text, marked 🔒), ideas and tasks; a tap sends one
   there. Only your account gets results (by user id, which is
   `OSBOT_OWNER_CHAT_ID` for a private chat); nothing is cached by Telegram.
   While inline mode is off the bot logs a one-line hint at startup.

Feedback and contact-form alerts: while osbot's heartbeat is fresh (under 3
minutes) it sends them; otherwise web sends them itself through the Bot API with
the same token, so alerts keep working while the bot is down. Each alert is sent
once either way (feedback: `osbot_feedback_alerts`; contact:
`contact_messages.alerted_at`). Contact cards carry ✓ Replied and 🗄 Archive.

Rotating the secret: change `OSBOT_API_SECRET`, `deploy.sh <current sha>` (web
and bot restart together). Rotating the token: `/revoke` in @BotFather, update
`OSBOT_TOKEN`, deploy.

## 15. Control panel (ops-agent)

`/app/ops` shows every `os.managed=true` container of the `anwar-os` compose
project (state, health, uptime, tag, restarts, CPU/RAM), tails logs, starts /
stops / restarts, and deploys another image tag. `/app/bots` adds bot stats.
Web never touches Docker: it signs requests to `ops-agent`, the only container
with `/var/run/docker.sock`, on the `internal` network (no ports, no internet).

1. In `.env`: `OPS_AGENT_SECRET` (`openssl rand -hex 32`),
   `OPS_AGENT_URL=http://ops-agent:8080`, and add `ops` to `COMPOSE_PROFILES`
   (e.g. `COMPOSE_PROFILES=bots,ops`).
2. `deploy.sh <current sha>`. It pulls `anwar-os-ops-agent:<sha>`, starts it
   after web and waits for its healthcheck. `DOCKER_GID` is read from the socket
   (set it in `.env` for hand-run `dc up`).
3. Open `/app/ops`: the cards list web, db, ops-agent, the edge Caddy (as
   `edge.caddy`; all protected) and
   the bots. Every action lands in "Activity" (table `ops_events`).

**Rules** (enforced by the agent, not the UI): only `os.managed=true` containers
of the projects in `OPS_AGENT_PROJECTS` (default `anwar-os,edge`) exist for it (one-off `compose run` containers don't);
`os.protected=true` ones (edge.caddy, web, db, ops-agent) can be restarted but never
stopped or deployed; a deploy can only switch the tag of the image the service
already runs. Requests are HMAC-SHA256 signed over timestamp, nonce, method,
path and body; the agent refuses anything older than 60 s or a reused nonce.

**Deploys from the panel** pull `repo:<tag>`, park the old container as
`<name>-ops-previous`, start a copy of it on the new tag (same env, limits,
networks and compose labels), wait for its healthcheck (`OPS_AGENT_DEPLOY_TIMEOUT`,
default 240 s), then remove the old one, or put the old one back if the new one
fails. The tag in `.env` is **not** changed: the next `deploy.sh` (every push to
main) or a hand-run `dc up -d <service>` brings the service back to the `.env`
tag. Use the panel for hotfix rollbacks and bot redeploys; use git for the rest.

If the agent died mid-deploy (rare), a stopped `<name>-ops-previous` may be left:
`docker rm -f <name>-ops-previous` and `dc up -d <service>`.

**Server section.** Below the services, `/app/ops` shows the host: disk (root
filesystem), memory + swap + memory stalls, load, uptime, kernel, a pending
reboot with the packages that asked for it, Docker's disk usage, the last
backup, and the TLS certificate expiry of every domain in `/opt/edge/sites`.
It comes from the agent's `GET /host` (services/ops-agent/README.md); the
agent reads it through read-only mounts set in `compose.prod.yml`: the host's
`/run` (non-recursive, for `/run/reboot-required`), `BACKUP_STATUS_DIR` and
`/opt/edge/sites`. Certificates are checked by web (the agent has no route
out): it dials each domain on 443 with SNI, cached for an hour. A section that
can't be read says why ("not mounted") instead of breaking the page.

First deploy with it: `deploy.sh <sha>` recreates ops-agent with the mounts
(Docker Engine ≥ 25 for the non-recursive mount: `docker version`). The backup
tile shows "Backup status unknown" until `backup.sh` has run once with the new
script; run it right away instead of waiting for the night:

```sh
sudo systemctl start anwar-os-backup.service
ls -l /var/backups/anwar-os-status/      # last.json, last-success.json (-rw-r--r--)
```

The deploy dialog lists tags from GHCR (anonymous for public packages) and
matches sha tags to commits of `GITHUB_REPO` for the message and date. Set
`GITHUB_TOKEN` (read:packages) if the packages are private; then also set
`OPS_AGENT_REGISTRY_USER` / `OPS_AGENT_REGISTRY_TOKEN` so the agent can pull.

## 16. Day-2 notes

- Logs: `dc logs -f web`, `edge logs --tail 200 caddy`. Docker rotates them
  (10 MB × 5 per container).
- `dc ps` shows health; `/api/health` is public for uptime monitors (§19).
- **Ops → Server** shows disk, memory, a pending reboot, the last backup and
  certificate expiry; osbot sends Telegram alerts for them (§19).
- **Locked out of SSH ("Connection refused")?** fail2ban bans an address for
  an hour after 5 failed logins (a few `ssh root@…` tries after bootstrap are
  enough, since root login is off). Wait it out, or unban from the Hetzner web
  console: Rescue → Reset root password → console `>_` → log in as root →
  `fail2ban-client set sshd unbanip <your IP>` → `passwd -l root`.
- Editing on the server over SSH: `ssh -t deploy@<IPV4> nano <file>` (`-t`
  for a terminal). Ghostty users: copy its terminfo once, or nano refuses to
  start (`Error opening terminal: xterm-ghostty`):
  `TERMINFO=/Applications/Ghostty.app/Contents/Resources/terminfo infocmp -x xterm-ghostty | ssh deploy@<IPV4> -- tic -x -`.
- `deploy.sh` takes the **full** 40-character sha (`git rev-parse origin/main`).
- **Labels:** services carry `os.managed=true` (listed by ops-agent),
  `os.protected=true` (visible but not stoppable/deployable from the panel: the
  edge Caddy, web, db), `os.role` (edge/app/data/bot); bot images add `os.kind=bot` and
  `os.name`. One-shot jobs are `os.managed=false`.
- Updating Caddy: bump the tag in `infra/edge/compose.yml`, then
  `edge pull && edge up -d` (a second or two without HTTPS for every site).
  Reload after editing a site file by hand:
  `edge exec caddy caddy reload --config /etc/caddy/base/Caddyfile --adapter caddyfile`. Postgres minor
  updates: `dc pull db && dc up -d db`. A **major** upgrade (17 → 18) needs a dump
  and restore into a new volume; don't just change the tag.
- Rotating `BETTER_AUTH_SECRET` signs everyone out. Rotating a database password:
  `ALTER ROLE ... PASSWORD` first (via `dc exec db psql -U postgres`), then `.env`,
  then `deploy.sh <current sha>`.
- IPv6 visitors reach Caddy through Docker's userland proxy, so Caddy logs show a
  Docker gateway address for them instead of the real client IP.
- That shared IPv6 address also means sign-in rate limits (per address) are
  shared by every IPv6 visitor; the per-account limit still applies. See
  "Security headers and limits" below.

## 17. Security headers and limits

Each header is set in exactly one place, so nothing is sent twice with
different values:

| Header | Where | Value / notes |
|---|---|---|
| `Strict-Transport-Security` | `infra/edge/Caddyfile` | 1 year, `includeSubDomains` |
| `X-Content-Type-Options` | `infra/edge/Caddyfile` | `nosniff` |
| `Referrer-Policy` | `infra/edge/Caddyfile` | `strict-origin-when-cross-origin` (the files `raw` route sends `no-referrer` itself) |
| `X-Frame-Options` | `infra/edge/Caddyfile`, removed for `/tg` and `/tg/*` in `infra/edge/sites/anwar-os.caddy.tmpl` | `DENY`, for old browsers; the CSP's `frame-ancestors 'none'` says the same. The Telegram Mini Apps (§22) don't get it: Telegram Web frames them, and their CSP decides |
| `Cross-Origin-Opener-Policy` | `infra/edge/Caddyfile` | `same-origin` |
| `Permissions-Policy` | `infra/edge/Caddyfile`, overridden in `infra/edge/sites/anwar-os.caddy.tmpl` | camera, microphone, geolocation, payment, usb off (passkeys use WebAuthn, which isn't listed, so it stays allowed); anwar.os allows `camera=(self)` for the document scanner's viewfinder |
| `Server`, `X-Powered-By` | removed by Caddy | Next's `X-Powered-By` is also off (`poweredByHeader: false`) |
| `Content-Security-Policy` (pages) | `src/proxy.ts` → `src/core/csp.ts` | per request, fresh nonce: `script-src 'self' 'nonce-…' 'strict-dynamic'`, Fontshare for styles/fonts, `https:` images, the `S3_ENDPOINT` origin (and `bucket.host` when not path-style) for uploads and previews, `frame-ancestors 'none'`, `upgrade-insecure-requests`. Mini App pages (`/tg…`, by path): `frame-ancestors https://web.telegram.org` and Telegram's script host |
| `Content-Security-Policy` (`/sw.js`, `/offline.html`) | `next.config.ts` | static strict policies; these files skip the proxy |
| `Cache-Control` for `/sw.js` | `next.config.ts` | `no-cache`, so a deploy's worker is picked up |

Why every page renders per request: Next stamps the nonce on its scripts only
while rendering. A prerendered (PPR) shell was built without one, and its
scripts would be blocked, so the root layout reads the nonce (`headers()`) and
opts out of the static shell (`instant = false`). Suspense still streams and
`use cache` data stays cached. Changing the S3 endpoint needs no rebuild: the
proxy reads `S3_*` at request time.

**Sign-in rate limits** live in Postgres (`auth.rate_limit`), so a deploy's
restart doesn't reset them:

- password sign-in (server action): 10 attempts per address and 20 per account
  per 15 minutes; 2FA codes: 10 per address per 15 minutes;
- Better Auth's own limiter for `/api/auth/*` (passkeys, Google, the HTTP
  sign-in endpoints): its built-in rules (3 per 10 s on sign-in and 2FA routes,
  100 per 10 s elsewhere), stored in the same table.

Both are on when `NODE_ENV=production`; `AUTH_RATE_LIMIT=off` (or `on`) in
`.env` overrides that. The client address is the last `X-Forwarded-For` entry,
which Caddy sets.

## 18. A second project on this server

A **static SPA** needs no container at all; the edge Caddy serves the files.
Shiftella (formerly Planuj Směny: React + Vite, backend on hosted Supabase) is
the first one:

1. DNS: A/AAAA for its domain (and `www`) → this server. On Cloudflare keep the
   records **DNS only** (grey cloud) so Caddy gets its own certificates.
2. Builds go to `/srv/sites/shiftella/{prod,dev}/releases/<sha>`, and a
   `current` symlink points at the live one (the project's own release script
   swaps it atomically; rollback = point it back). Upload from CI with a
   separate SSH key whose forced command only allows that.
3. Site file, once (the project may ship its own instead, with its CSP):
   ```sh
   cd /opt/anwar-os/repo/infra/edge/sites
   sed -e 's|__DOMAIN__|shiftella.app|g' -e 's|__ROOT__|shiftella/prod/current|g' \
     static-spa.caddy.tmpl > /opt/edge/sites/shiftella.caddy
   edge exec caddy caddy reload --config /etc/caddy/base/Caddyfile --adapter caddyfile
   ```
   `index.html` and other non-asset files are served `no-cache`, hashed
   `/assets/*` are immutable, and a missing asset is a real 404.

A project **with its own containers** follows the anwar.os pattern: its own
directory in `/opt/<project>`, its own compose project name, no `ports:`, web on
the external `edge` network with an alias `<project>-web`, `mem_limit:` on every
service, and its deploy writing `/opt/edge/sites/<project>.caddy` then reloading
Caddy. Add the project to `OPS_AGENT_PROJECTS` in anwar.os's `.env` (e.g.
`anwar-os,edge,myproject`) to manage it from `/app/ops`; its services show up
as `myproject.web` and so on.

## 19. Monitoring and alerts

Three layers, each covering what the one before can't see:

| Layer | Runs | Catches | Tells you |
|---|---|---|---|
| **Server alerts** | osbot, every 5 min, on the server | disk, memory, backups, certificates, containers, pending reboot, ops-agent, the weekly files storage check, the monthly restore drill, and new errors in the error log | Telegram (osbot), once on trouble and once on recovery |
| **Uptime** | GitHub Actions, every 10 min (`.github/workflows/uptime.yml`) | the whole server or a site down (from outside) | Telegram, once down and once back |
| **Backup dead-man's switch** | healthchecks.io (optional) | the nightly backup silently not running at all | e-mail / its integrations |

### Server alerts (osbot)

osbot calls `POST /api/internal/osbot/ops-alerts/check` every 5 minutes; web
reads ops-agent's `GET /host`, the service list and the certificates, applies
the rules below (`src/modules/ops/lib/server.ts`, the same ones that colour
Ops → Server) and keeps what you were told in `ops_alert_state`. Each problem is
sent once with its details and an **Open Ops** button, and once more when it
is resolved; bot restarts and deploys repeat nothing (osbot acks each message
after sending it).

| Kind | Fires when |
|---|---|
| Disk | root filesystem more than 85 % used |
| Memory | under 10 % of RAM available, or tasks stalled on memory ≥ 10 % of the last minute (PSI), or swap ≥ 90 % full |
| Backups | the last run failed, the last good one is older than 26 h, no status yet, or the status can't be read |
| Certificates | a site's certificate expires in under 14 days, has expired or isn't trusted (Caddy renews 30 days ahead, so this means renewal is failing) |
| Services | a managed container is down (crashed, OOM-killed), unhealthy or restarting; stopped on purpose doesn't count |
| Reboot | `/run/reboot-required` older than 2 days (unattended-upgrades should have rebooted at 04:30) |
| Agent | ops-agent configured but not answering (everything else is paused then) |
| Files storage | the weekly files storage check (below) found lost, wrong-size or orphaned files, failed, or hasn't run for 9 days |
| Restore drill | the last monthly restore drill (§11) failed, or none passed for 35 days (nothing before the first one passes) |
| Errors | a new error in the error log (below), or a resolved one that came back: one message each, with **Open** and **✓ Resolve** |

If web itself doesn't answer two checks in a row (10 min), osbot says
"anwar.os isn't answering" on its own and "answers again" when it's back.

**Silencing:** Ops → Server → **Telegram alerts**: switch a kind off (it is not
tracked at all until switched back on, then a problem still there is announced;
errors that came in meanwhile aren't replayed),
or **Mute all** for 1, 8 or 24 h (held, not dropped: whatever is still wrong
when the mute ends is sent then). Nothing to configure on the server beyond
osbot (§14) and ops-agent (§15).

### Error log (Ops → Errors)

Server-side errors are kept in Postgres, so you hear about a broken page
without reading container logs:

- **What is caught:** everything Next catches while serving a request
  (`onRequestError` in `src/instrumentation.ts`: Server Component renders,
  route handlers, server actions, the proxy), unhandled rejections and
  exceptions outside a request, failures the internal APIs answer with a 500,
  and the bots' own unhandled exceptions (osbot and the expense bot send them
  to `POST /api/internal/{osbot,budget-bot}/errors/report`; at most 10 a minute
  each, the same one once a minute).
- **What is kept:** the error's name, its message and a short stack (12
  frames), with anything that looks like a secret, token, password, query
  string or email address replaced; the route pattern (`/app/notes/[id]`,
  never the query string), method, where in Next it happened and the digest
  shown on the error page. Never request bodies, headers, cookies or the
  environment.
- **Grouping:** one row per cause: the fingerprint is the source, the name,
  the message with ids, numbers and quoted values replaced, and the top frame
  of our own code without line numbers or build hashes, so a bug stays one
  group across requests and deploys. Each group counts occurrences and keeps
  a 24-hour histogram (the sparkline).
- **Resolve** in one tap (Undo in the toast, or ✓ Resolve in Telegram). A
  resolved error that happens again reopens ("came back") and is announced
  again. The Ops card's badge counts unresolved groups.
- **Telegram:** at most 4 messages an hour; when more errors are waiting, the
  4th is a summary of the rest, and anything past that waits for the next hour.
- **Limits:** the only write path is `app.record_error()` (security definer):
  120 occurrences a minute in total (the rest are dropped, so a storm can't
  fill the disk), at most 1000 groups (resolved and long-quiet ones go first),
  and groups unseen for 90 days are deleted.

### Files storage check (weekly)

The nightly backup dumps Postgres only; uploaded files live in the bucket and
nothing else. Once a week the app checks that the two still agree, so a lost
file is noticed while there is still a copy somewhere to restore it from.

- **When:** osbot calls `POST /api/internal/osbot/files-check/run` every
  Monday from 04:00 (`OSBOT_TIMEZONE`), with `maxAgeHours: 20` so a retry or a
  restart doesn't list the bucket twice. **Ops → Server → Files storage →
  Check now** runs it by hand (3 per 10 minutes).
- **What:** web reads every account's `files_files` rows
  (`app.files_storage_inventory()`, site owner only), lists the bucket
  (ListObjectsV2, 1000 per page), reads the rows again, and compares
  (`src/modules/ops/lib/files-check.ts`):

  | Finding | Means | What to do |
  |---|---|---|
  | **Missing** | a row whose object is gone (confirmed with a HEAD) | restore the object from a copy, or delete the file in Files |
  | **Wrong size** | the object's size differs from the row's | same |
  | **Orphaned** | an object no row points at, older than 24 h: an abandoned upload or a delete that didn't reach storage | **Delete orphans** in the tile |
  | Uploading | the same, younger than 24 h | nothing: an upload in flight |

  The backups' prefix (`BACKUP_PREFIX/`, `postgres/` by default) is counted
  apart and never touched. Other prefixes that aren't Files uploads go in
  `FILES_CHECK_IGNORE_PREFIXES=postgres/,exports/` in `infra/.env` (it replaces
  the default), then `dc up -d web`.
- **Telling you (quiet by design):** the result is stored (`ops_files_check`)
  and the 5-minute server alerts read it as the kind **Files storage**: lost
  or damaged files (`files:missing`), leftovers (`files:orphans`), and a failed
  or stale run (`files:check`, no run for 9 days) each come once, and once more
  when resolved. A clean week sends nothing; the tile shows the last run.
  Switch the kind off in Telegram alerts like any other.
- **Delete orphans** deletes only objects that, checked again at the click,
  have the shape of a Files key (`<owner>/<uuid>`), still have no row, still
  exist and are older than 24 h; then the check runs again. Other unknown keys
  are listed for you to remove by hand. Nothing is ever deleted on its own.

The check needs the S3 key to be allowed to list the bucket (`ListBucket`). A
key without it makes the run fail ("Access Denied (HTTP 403)"), which is
reported as `files:check`.

### Text search inside files

Uploads to Files are read in the background so search finds them by the words
inside (docs/ARCHITECTURE.md → Search). Nothing to configure: no env, no
external service, no extra container. The OCR language data ships in the
image (`public/ocr`, copied by `pnpm build`), the tesseract.js and pdf.js
runtime files are traced into the standalone output by `next.config.ts`.

- **After the deploy that adds it**: files uploaded before have no text yet.
  **Ops → Server → Text search → Index existing files** queues them all
  (personal documents in Documents and types it can't read are marked skipped
  at once); the tile shows the progress. A few hundred files take minutes:
  a text PDF reads in well under a second, a scanned page in ~1-3 s.
- **Retry failed** in the same tile queues the failed ones again (a timeout,
  a file missing from storage). A single file: its page → Text → Re-run.
- **Memory**: one OCR worker adds ~150-200 MB to `web` while files are being
  read, and goes away when the queue is empty; that fits the 1536 MB
  `mem_limit` (web peaks around 750 MB). If `web` ever gets close, look at
  Ops → Server → Memory while a backfill runs.
- **Restarts**: a file being read when `web` restarts is picked up again
  30 s after boot (a claim older than 15 minutes counts as abandoned).

### Uptime from outside (GitHub Actions)

`.github/workflows/uptime.yml` checks, every 10 minutes with 3 tries 20 s
apart:

| Target | Expect |
|---|---|
| `https://anwar-os.com/api/health` | 200 (web up and Postgres answering) |
| `https://shiftella.app/` | 200 |
| `https://dev.shiftella.app/` | 401 (up, behind basic auth) |

It messages Telegram only on a change (state in the Actions cache), and runs
without messages until the secrets exist. **To turn the messages on** (once):

1. GitHub → the repository → **Settings → Secrets and variables → Actions →
   New repository secret**:
   - `UPTIME_TELEGRAM_TOKEN` = osbot's token (`OSBOT_TOKEN` from `infra/.env`;
     sending through the Bot API doesn't disturb the bot's polling), or any
     other bot's token you've started a chat with;
   - `UPTIME_TELEGRAM_CHAT_ID` = your chat id (`OSBOT_OWNER_CHAT_ID`).
2. **Actions → Uptime → Run workflow** once: the run's summary lists every
   target; with everything up nothing is sent.

Optional: a repository **variable** `UPTIME_TARGETS` replaces the list (one
`name|url|expected status` per line). GitHub may start scheduled runs a few
minutes late, and pauses schedules in a public repository after 60 days
without commits (a push or a manual run re-enables them).

### Backup dead-man's switch (healthchecks.io, optional)

The server alerts notice a stale backup only while the server and osbot run.
healthchecks.io notices a backup that stopped even when everything is down:

1. Sign up at healthchecks.io (free plan), **Add Check**: name `anwar-os
   backup`, schedule **Cron** `15 3 * * *`, time zone `Europe/Prague`, grace
   time **2 hours** (the timer adds up to 15 min of jitter; a backup takes a
   minute or two).
2. Copy the ping URL (`https://hc-ping.com/<uuid>`) into `infra/.env`:
   `BACKUP_PING_URL=https://hc-ping.com/<uuid>`. `backup.sh` pings it on
   success and `<url>/fail` on failure, so a failure alerts at once.
3. `sudo systemctl start anwar-os-backup.service`; the check turns green.
4. In healthchecks.io → Integrations, add e-mail (default) and, if you like,
   Telegram.

## 20. AI assistant (Claude)

One Anthropic API key on **web** switches on three features:

- **Assistant** (`/app/assistant`, also in ⌘K and More): a chat that reads your tasks,
  calendar, budget, notes, inbox, files… through the modules' own actions, as you (RLS).
  Anything that would change data (create/complete/reschedule a task, add an event or an
  expense, delete…) shows a confirm card first; nothing runs until you tap it. Chats are
  stored in Postgres (`assistant_*` tables, private to you); delete them from History.
- **Receipt photos**: Budget quick add → 📷, and sending a photo to the expense bot. Claude
  reads total, shop, date and a category; you check the card (in the bot: its usual
  category picker, the guess ticked first), then save. The photo is
  read once and never stored. The bot never sees the key: it sends the photo to web.
- **Sort with AI** (Inbox → To process): one request suggests a place (task, note, link,
  idea, event or keep) and a clean title for each of the 30 oldest items, with a due date,
  list or project for tasks when obvious. You change or untick them in a review sheet;
  nothing is filed until you press File. Counts against the assistant's rate limit and
  monthly budget; usage is logged as `inbox`.

Without the key all three are off and say "Add ANTHROPIC_API_KEY on the server".

The key also adds a **Plan for today** to osbot's morning brief: 2–4 lines from the chat
model at low effort, written at most once a day per owner (cached in `osbot_brief_plans`,
so /brief and 🔄 Refresh don't call Claude again; about a third of a cent a day). It counts
toward `ASSISTANT_MONTHLY_LIMIT_USD` (kind `plan` in the usage log) and is left out when
the key is missing, the budget is used up, or Claude is slow (the brief waits 6 s) or
failing. Switch: **Settings → Telegram → AI plan in the morning brief**. No extra env.

The assistant also answers in Telegram: `/ask <question>` to osbot (§14). It is the same
chat engine, tools, confirm cards (as ✅ Confirm / ✖️ Cancel buttons), rate limit and
monthly budget, in one ongoing conversation that also shows under Assistant in the app;
`/new` starts a fresh one. Plain messages to osbot stay quick capture. Nothing extra to
configure: osbot needs only its usual `OSBOT_*` settings, web needs the key.

### Switch it on

1. In the [Anthropic Console](https://console.anthropic.com): **Settings → Billing**, add
   credit (and optionally a monthly spend limit there too); then **API keys → Create key**,
   name it `anwar-os`. Copy it (`sk-ant-…`), it is shown once.
2. On the server:
   ```sh
   nano /opt/anwar-os/repo/infra/.env
   # ANTHROPIC_API_KEY=sk-ant-...
   # optional: ASSISTANT_MONTHLY_LIMIT_USD=10   (the app stops new chat turns at this estimate)
   dc up -d web            # recreate web with the new environment (no new image needed)
   ```
   Or simply `./deploy.sh <current sha>`. Only `web` gets these variables
   (`infra/compose.prod.yml`); web needs outbound HTTPS to `api.anthropic.com` (it has it).
3. Check: open **Assistant**, ask "What's on today?". Tool chips ("Searched tasks · 3
   found") show what it looked up. Ask "Add a task: test the assistant" → a confirm card →
   Confirm → the task appears in Tasks. **Settings → AI assistant** shows the models and
   this month's requests, tokens and estimated cost.
4. Receipts: Budget → 📷 next to Add, or send a receipt photo to the expense bot.
5. Telegram: send osbot `/ask What's on today?`. "typing…" shows while it works (a turn can
   take up to 150 s; the bot waits 180 s). `/ask Add a task: test from Telegram` → a card
   with ✅ Confirm → the task appears. With the key missing the bot answers "The assistant
   is off"; past `ASSISTANT_MONTHLY_LIMIT_USD`, "This month's assistant budget is used up".

### Models and cost

| Use | Default | Override |
|---|---|---|
| Chat with tools | `claude-sonnet-5-5` (fast, strong tool use; $2 / $10 per M tokens) | `ASSISTANT_MODEL` (e.g. `claude-opus-5-5` for harder questions) |
| Receipt photos | `claude-haiku-5-5` (vision, cheapest; well under a cent per receipt) | `RECEIPT_MODEL=claude-sonnet-5-5` if it misreads receipts |

- Chat runs at low thinking effort (`ASSISTANT_EFFORT`, default `low`), replies are capped
  at `ASSISTANT_MAX_TOKENS` (default 8192), and the system prompt + tool list are cached
  (prompt caching), so follow-up turns mostly pay cache-read prices. A typical turn costs
  around a cent; the Settings line estimates from list prices (the Console has the real bill).
- Limits per user: 30 chat messages per 10 minutes and 300 per day (web and Telegram
  together); 60 receipt photos per hour. Optional hard stop: `ASSISTANT_MONTHLY_LIMIT_USD`
  (also for `/ask`).
- Server-side fallback is on (`server-side-fallback-2026-07-01`, `fallbacks: "default"`):
  if a model declines for policy reasons, the API may retry on another model.

Rotating the key: create a new one, replace it in `.env`, `dc up -d web`, then delete the
old key in the Console. Turning AI off: empty `ANTHROPIC_API_KEY`, `dc up -d web`; stored
chats stay and come back when the key does.

New tables (migration from `db/modules/assistant.sql` + the generated table migration):
`assistant_conversations`, `assistant_messages` (append-only), `assistant_usage` (token log).
`0072_assistant_telegram` adds `assistant_conversations.telegram` (the conversation `/ask`
continues; at most one per owner); the `migrate` job applies it on deploy.
`0075_brief_plan` adds `osbot_brief_plans` (the brief's daily plan, RLS) and
`osbot_settings.brief_plan` (on by default).

### Voice messages to osbot (ElevenLabs)

A voice message to osbot is transcribed by ElevenLabs Speech-to-Text (Scribe) and then
goes to the assistant like `/ask`: the bot replies with `🎙 Heard` and the transcript, then
the answer. Nothing is saved by itself; 📥 Save instead under the transcript offers the
Inbox, a task, a note and the other places. The language is detected (Russian, Czech, English all work).

How it runs: the bot downloads the recording from Telegram and posts it to web
(`POST /api/internal/osbot/voice`, signed like every osbot call); web sends it to
`api.elevenlabs.io` and answers with the text. The key lives on web only, the audio is not
stored (ElevenLabs keeps requests per its own policy; zero retention is an enterprise
option), and each message logs its seconds in `assistant_usage` (kind `voice`).

1. In ElevenLabs: **Developers → API keys → Create key**, name it `anwar-os`. Restricting
   it to Speech to Text is enough.
2. On the server:
   ```sh
   nano /opt/anwar-os/repo/infra/.env
   # ELEVENLABS_API_KEY=...
   # optional: VOICE_MONTHLY_LIMIT_MINUTES=120   (default 120; 0 = no cap)
   # optional: VOICE_MODEL=scribe_v3            (default; scribe_v2 costs the same)
   dc up -d web
   ```
   osbot needs nothing new (it must run a build with the voice handler).
3. Check: send osbot a short voice message → `🎙 Heard …` and `📥 Saved to Inbox`.
   **Settings → AI assistant** shows "Voice in Telegram · on" and this month's voice
   messages, minutes and estimated cost. Without the key osbot answers "Voice messages are
   off: add ELEVENLABS_API_KEY on the server."

Cost and limits: Scribe is $0.20 per hour of audio, billed per second (a 1-minute note is
about a third of a cent; on a subscription it comes out of the plan's credits). Messages
are capped at 5 minutes, 20 per 10 minutes, and `VOICE_MONTHLY_LIMIT_MINUTES` per month
(default 120 minutes ≈ $0.40); past it osbot says this month's voice minutes are used up.
Voice does not count toward `ASSISTANT_MONTHLY_LIMIT_USD`. Migration `0073_voice_usage`
adds `assistant_usage.audio_seconds` and the `voice` kind.

**The expense bot** takes voice messages too, with the same key and limits (nothing new in
`.env`; web and the bot must both run a build with it): `POST /api/internal/budget-bot/voice`
transcribes, and the bot reads the amount itself when the transcript has digits. Amounts
said in words ("двести пятьдесят кофе") go to `POST /api/internal/budget-bot/voice/entry`,
one small Claude call (`RECEIPT_MODEL`, default Haiku, well under a tenth of a cent; logged
as kind `entry` and counted in the month's Claude spend like receipts, at most 60 an
hour), so that part needs `ANTHROPIC_API_KEY`; without it digits still work. Migration
`0080_usage_kind_entry` adds the `entry` kind. Check: send the expense bot "two hundred
fifty coffee" → `🎙 Heard …` and the category picker for 250.

## 21. Shiftella usage in Analytics

`/app/analytics/shiftella` shows how many devices open the Shiftella app: per day, by
platform, country, system and app version. Shiftella counts the opens anonymously in its
own Supabase (`app_open_daily`) and serves only aggregates from its `usage-export` edge
function; no device id, IP or account ever reaches this server. Web fetches it server-side
with a bearer token and caches the answer for 15 minutes; the browser never sees the token.

1. Generate one token (`openssl rand -hex 32`) and set it in both places yourself:
   - Shiftella's Supabase project → Edge Functions → Secrets → `USAGE_EXPORT_TOKEN`;
   - `infra/.env` here:
   ```bash
   SHIFTELLA_USAGE_URL=https://<project-ref>.supabase.co/functions/v1/usage-export
   SHIFTELLA_USAGE_TOKEN=<the same token>
   dc up -d web
   ```
2. Check: **Analytics → Shiftella** shows the numbers. "Shiftella isn't connected" means
   the variables are empty; "Shiftella didn't answer" means the function is down, not
   deployed, or the tokens differ (it answers 401).

`/app/analytics/shiftella/health` asks the same function with the same token
(`?view=health&days=30`) for uptime, app errors, scheduled jobs and the security
self-check; nothing more to set. The answer is cached for a minute. "Not
available yet" means Shiftella's production still runs a release from before that view.
"No fresh data" means Shiftella didn't answer or its last check is older than 15 minutes:
the monitor runs on Shiftella's Supabase, so it can't report Supabase itself being down.
Outages come to Telegram from Shiftella; this server sends nothing about them.

## 22. Telegram Mini Apps

Each bot opens its own small screen inside Telegram (code in `src/app/tg/`):

| Bot | Mini App | Shows |
|---|---|---|
| Expense bot | `/tg/budget` | quick add (out / in, category chips, note, date, account when there are several currencies), this month vs last month, category bars, limits, recent transactions with edit and delete |
| osbot | `/tg/today` | today's and overdue tasks (tick, tomorrow, quick add), today's calendar, habits with streaks, active goals with +1; its header leads to Inbox and Quick note, and its More sheet to Trip, Maintenance and People |
| osbot | `/tg/inbox` | inbox triage: one unprocessed item at a time (with the count), filed as Task / Note / Link / Idea / Event, Delete (with Undo) or Skip; swipe right = the likely destination, left = delete |
| osbot | `/tg/note` | quick note: optional title and text, saved as a private note with Telegram's main button |
| osbot | `/tg/trip` | the trip under way, or the next one (a switcher when several are ahead): "Day 3 of 8", document warnings, the day's plan (time, address to maps, booking reference to copy), the day's tickets (open the file), the packing list with tap-to-tick, open by itself the day before and on the first day |
| osbot | `/tg/maintenance` | Overdue and Due soon: ✓ Done (with Undo), ⏰ 1 week, ⏰ 1 month; tap an item for how often it repeats, when it was last done, its notes |
| osbot | `/tg/people` | birthdays of the next 30 days with their open gift ideas (a linked idea opens the shop), Time to catch up with 💬 Talked (an optional line, with Undo), search to call or message anyone |

All open at `/tg`, which signs in and then forwards to the screen named by `startapp`:
`budget`, `budget-month`, `budget-recent`, `today` (or `tasks`), `calendar`, `habits`,
`goals`, `inbox`, `note`, `trip`, `maintenance`, `people` (`src/lib/telegram-mini-app.ts`). Each screen has "Open full app
↗", which opens the matching `/app` page in the system browser, where the browser's own
sign-in applies.

### How signing in works

1. Telegram opens `https://anwar-os.com/tg?startapp=…`. Already signed in: straight on.
2. Otherwise the page posts `Telegram.WebApp.initData` (the launch data Telegram signs
   for the bot) to `/api/auth/telegram/sign-in`, a Better Auth endpoint
   (`src/lib/telegram-sign-in.ts`).
3. web checks the HMAC with each configured bot's token (constant-time; `OSBOT_TOKEN`,
   `BOT_EXPENSES_TOKEN`), that `auth_date` is under 5 minutes old, that the Telegram user
   is that bot's owner (`OSBOT_OWNER_CHAT_ID`; `BOT_EXPENSES_OWNER_ID`, defaulting to it),
   that **Settings → Telegram → Sign in from Telegram** is on, and that this initData
   hasn't signed in before (one use, counted in `auth.rate_limit`). 5 attempts per minute
   per address.
4. It creates an ordinary Better Auth session for the site owner (same cookie, 30 days,
   listed and revocable like any other) and answers with the page to open.

**Trade-off:** with the switch on, the owner's Telegram account is a way into anwar.os on
its own: no passkey, password or 2FA code. Anyone who controls that Telegram account (a
stolen phone with Telegram unlocked, a hijacked session) gets in. The switch is off by
default; turning it on needs a recent sign-in, like adding a passkey. Turning it off stops
new Telegram sign-ins; sessions already made stay until they expire or you sign out.

### Switch it on

1. **web needs the tokens.** osbot's are already there (`OSBOT_TOKEN`,
   `OSBOT_OWNER_CHAT_ID`, §14). For the expense bot, `compose.prod.yml` now passes
   `BOT_EXPENSES_TOKEN` and `BOT_EXPENSES_OWNER_ID` (from the same `infra/.env` as the bot)
   to web as well; nothing to add if §13 is done. web never calls Telegram with it, it
   only checks signatures. `deploy.sh <sha>` (the normal deploy) applies it.
2. **Settings → Telegram → Mini Apps → Sign in from Telegram**: on. It lists which bots'
   Mini Apps this server accepts. If it says "Confirm it's you first", sign in again.
3. **BotFather**, for each bot (`/mybots` → the bot → Bot Settings):
   - *Configure Mini App* → Enable → URL `https://anwar-os.com/tg?startapp=budget` (expense
     bot) or `https://anwar-os.com/tg?startapp=today` (osbot). That's the bot's main Mini
     App: the "Open" button on its profile and `t.me/<bot>?startapp=<page>` links.
   - Leave *Menu Button* as the command list. The bots open their Mini App from a
     **📱 Open Budget** / **📱 Open Today** button under `/start` and `/help` (osbot also on
     the `/today` card), built from `BOT_EXPENSES_APP_URL` / `OSBOT_APP_URL`. osbot adds
     **📱 Open Inbox** under `/help` and under every "Saved to Inbox" card.
   Bot messages can also carry inline `web_app` buttons with any `/tg?startapp=…` URL.
   Not reply-keyboard buttons: Telegram sends no signed launch data from those, so the
   page can't sign in (it says so).
4. **Edge (Telegram Web only).** The phone and desktop Telegram apps open Mini Apps in
   their own webview and work without this. Telegram Web (web.telegram.org) shows them in
   an iframe, which the shared `X-Frame-Options: DENY` forbids, so the site file
   `infra/edge/sites/anwar-os.caddy.tmpl` removes that header for `/tg` and `/tg/*` (their
   CSP allows only `https://web.telegram.org` as a parent; every other page keeps `DENY`
   and `frame-ancestors 'none'`). `deploy.sh` renders that file and reloads the edge Caddy
   on every deploy, so the normal deploy applies it; nothing to run by hand. To apply it
   before a deploy, or after editing the template on the server:
   ```bash
   cd /opt/anwar-os/repo/infra
   sed "s/__DOMAIN__/$(sed -n 's/^DOMAIN=//p' .env | tail -n 1)/g" edge/sites/anwar-os.caddy.tmpl > /opt/edge/sites/anwar-os.caddy
   edge exec caddy caddy reload --config /etc/caddy/base/Caddyfile --adapter caddyfile
   ```
   Check: `curl -sI https://anwar-os.com/tg | grep -i -E 'x-frame|frame-ancestors'` shows
   only the CSP with `frame-ancestors https://web.telegram.org`, while
   `curl -sI https://anwar-os.com/ | grep -i x-frame` still shows `DENY`.
   The shared `infra/edge/Caddyfile` itself is unchanged apart from a comment.
5. Check: open the bot, tap its Mini App. The first time it signs in and lands on Budget
   or Today; "Couldn't sign you in" says why (switch off, wrong account, too old: close
   and reopen).

Inside Telegram Web the session cookie is `SameSite=None; Partitioned` (a cookie only for
pages framed by Telegram Web); browsers that block every third-party cookie (Safari) can't
keep it, and the page says so: use the Telegram app there. Elsewhere it is the normal
`SameSite=Lax` cookie. Migration `0077_telegram_sign_in` adds
`osbot_settings.telegram_sign_in` (default off).

## 23. Email to Inbox

Forward an email to `inbox@anwar-os.com` and it lands in the Inbox, marked "📧 Email":
the subject as the first line, the plain-text body (an HTML-only email as text; nothing
from an email is ever shown as HTML), quoted replies and signatures left out, the one
link of a "look at this" email as the item's link. PDFs, photos and `.ics` invites
(at most 10, each type checked against the file's first bytes) go to
**Files → Inbox → Email** and are linked from the item; anything else is named in the
item as not saved. An invite with one event puts "Title 2026-12-23 14:00-15:00" first,
so **Event** files it. `inbox+task@`, `inbox+note@` and `inbox+idea@` skip the inbox
and file it straight away (they need subaddressing, step 2). The same email
(Message-ID) lands once.

```
sender ──SMTP──> Cloudflare Email Routing ──> Email Worker ──HTTPS, signed──> /api/inbound/email
```

**Security model.**

- **Who may send:** only your own addresses. The Worker refuses (a permanent SMTP
  error, so the sender's server bounces it) mail over 10 MB, mail whose single `From:`
  isn't in its `ALLOWED_SENDERS`, and mail without Cloudflare's own DMARC pass for
  that From domain (or a passing DKIM signature of it) in the first
  `Authentication-Results` field, which Cloudflare adds at the top before the Worker
  runs. A forged `From: you@…` fails DMARC; fields a sender adds lower down are
  ignored. So forwarding by hand from your mail app works; an automatic forwarding
  rule (which keeps the original sender) is refused by design.
- **Worker → anwar.os:** `/api/inbound/email` is reachable from the internet (it isn't
  under `/api/internal/*`, which the edge hides), so everything rests on the signature:
  HMAC-SHA256 with `INBOUND_EMAIL_SECRET` over timestamp, nonce, method, path and
  body, a 60-second window, each signature accepted once (the same wrapper as the
  bots' APIs, `src/core/internal-api.ts`). Without the secret the endpoint answers 404.
- **Checked again on the server:** the sender against `INBOUND_EMAIL_ALLOWED_SENDERS`
  (empty = the owner account's email), the DMARC / DKIM verdict, the 10 MB limit, the
  payload's shape. Rate limits (in `auth.rate_limit`): 30 requests per 10 minutes per
  client address before the signature is checked, 60 emails per hour after it.
- **Logs:** one line per email with the outcome and an attachment count; never an
  address, subject or body. The Worker's Workers Logs are off (an email event's entry
  would carry the envelope addresses).
- **Why env vars, not Settings, for the allow-list:** the Worker needs the list itself
  (to refuse at SMTP time, before anything reaches the server), it changes about never,
  and a list in `.env` / Worker secrets can't be widened from a browser session.

### Before you start: DNS and existing mail

Email Routing needs **anwar-os.com as a zone on Cloudflare** (its nameservers at
Cloudflare). §3 describes Vercel DNS; if the domain's DNS still lives at Vercel, move
the zone to Cloudflare first (recreate the A/AAAA/CAA records there as **DNS only**,
grey cloud, so Caddy keeps getting its own certificates; then switch the nameservers
at the registrar).

Enabling Email Routing **replaces the domain's MX records** with Cloudflare's and adds
an SPF TXT record (`v=spf1 include:_spf.mx.cloudflare.net ~all`). anwar.os itself sends
no email and the repo sets up no mail for the domain, but check before you enable it:

```sh
dig +short MX anwar-os.com
dig +short TXT anwar-os.com | grep -i spf
```

- **No MX, no SPF:** nothing to lose; go ahead.
- **MX records exist** (a mailbox or forwarder at the domain, e.g. Google Workspace,
  Zoho, ImprovMX): enabling Email Routing on the apex stops that mail. Either move
  those addresses into Email Routing too (Routing rules → "Send to an email" for each
  address, catch-all if you had one) **before** switching, or keep the apex as it is and
  enable Email Routing on a subdomain instead (e.g. `in.anwar-os.com`, then the
  address is `inbox@in.anwar-os.com`; Email Routing → Settings → Subdomains).
- **An SPF record exists** (you send mail as the domain): a domain may have only one
  SPF record. Merge Cloudflare's `include:_spf.mx.cloudflare.net` into the existing one
  instead of adding a second.

### Switch it on

1. **Secret.** On your laptop: `openssl rand -hex 32`. Keep it for steps 4 and 5 (and in
   your password manager).
2. **Email Routing** (Cloudflare dashboard → anwar-os.com → **Email** → **Email
   Routing**): **Get started / Enable**, let it add its MX and TXT records (see above).
   Then **Settings → Subaddressing: on**, so `inbox+task@` reaches the `inbox` rule
   with the `+task` kept for the Worker.
3. **Worker.** In the repo on your laptop (`pnpm install` done once in the root):
   ```sh
   cd infra/cloudflare/email-inbox
   npx wrangler@4.171.1 login                           # once, in the browser
   npx wrangler@4.171.1 secret put INBOUND_EMAIL_SECRET # paste the step-1 secret
   npx wrangler@4.171.1 secret put ALLOWED_SENDERS      # your addresses, comma-separated
   npx wrangler@4.171.1 deploy
   ```
   `INBOX_URL` is in `wrangler.toml` (`https://anwar-os.com/api/inbound/email`); change it
   there if the domain differs. The Worker has no public URL (`workers_dev = false`).
4. **Route the address.** Email Routing → **Routing rules** → **Create address**:
   custom address `inbox`, action **Send to a Worker**, destination
   `anwar-os-email-inbox`. Save, and check the rule is **Active**.
5. **Server.** In `/opt/anwar-os/repo/infra/.env`:
   ```sh
   INBOUND_EMAIL_SECRET=<the step-1 secret>
   INBOUND_EMAIL_ALLOWED_SENDERS=you@gmail.com,you@icloud.com
   ```
   then `dc up -d web` (or the next deploy). `compose.prod.yml` passes both to web.
   The migrations `inbox_email` and `inbox_email_rls` (the `email` source and
   `inbox_files`) run with the normal deploy.
6. **Test.** From one of the allowed addresses, forward any email with a PDF to
   `inbox@anwar-os.com`. Within a few seconds it is in the Inbox ("📧 Email") with the
   PDF linked, and in Files → Inbox → Email. Then `inbox+task@anwar-os.com` (lands as a
   task). From an address that is **not** on the list you should get a bounce
   ("This address only accepts mail from its owner").
   - Watch the Worker live: `npx wrangler@4.171.1 tail` in
     `infra/cloudflare/email-inbox` (lines like `inbox-email: delivered`,
     `rejected (not_authenticated)`, `temporary failure (401)`).
   - Server side: `dc logs web | grep "inbound email"`.
   - `temporary failure (401)`: the two secrets differ. `(404)`: `INBOUND_EMAIL_SECRET`
     isn't set on web. The sender's server retries for a while, so a fixed setup still
     delivers it.
   - Email Routing → **Activity log** shows each message and what the Worker did.

To switch it off: delete the routing rule (mail to `inbox@` bounces) or unset
`INBOUND_EMAIL_SECRET` on web (the Worker gets 404 and the mail is retried, then
bounced).

## 24. Prague departures (Golemio)

**Transport** (`/app/transport`, a Today tile, osbot's `/bus` and a line in the morning
brief) shows the next trams, buses, metros and trains from the saved PID stops, live.
The data comes from Golemio, Prague's open-data platform (`/v2/pid/departureboards` and
`/v2/gtfs/stops`). Web fetches it server-side with the key, caches each board for 25 s
(the last good one is kept up to 3 minutes if Golemio is down, 4 s timeout) and the stop
list for a day; the browser and osbot never see the key. Without it Transport says
"Departures are off", the Today tile hides and `/bus` says to add the key.

1. Get a key (free):
   1. Open <https://api.golemio.cz/api-keys> and **sign up** (name, email, password).
   2. Confirm the email Golemio sends, then sign in there.
   3. In the dashboard, **generate an API key** and copy it (a long token; it is sent as
      the `X-Access-Token` header).
2. On the server:
   ```sh
   nano /opt/anwar-os/repo/infra/.env
   # GOLEMIO_API_KEY=<the token>
   dc up -d web
   ```
   osbot needs nothing new (it must run a build with `/bus`).
3. Check: **Transport** → Add a stop → search "Malostranská" → tick the platforms going
   your way → Add stop: the board shows departures with line badges and delays. Then
   `/bus` in osbot. "Departures from here are unavailable right now" on a board means
   the key is wrong or Golemio is down (web's log has `transport: board unavailable`
   with the reason, e.g. "Golemio refused the key").

For development without a key, `GOLEMIO_FIXTURE=1` in the shell running `next dev` serves
made-up stops (Malostranská, Anděl, Bílá Hora, two Nádraží) and moving departures from
`src/modules/transport/lib/fixture.ts`. It is ignored when `NODE_ENV=production`.
Migrations `transport` and `transport_rls` add `transport_stops` (owner-only RLS).

## 25. Parcel tracking

Parcels (`/app/parcels`, owner only) asks the carriers for a parcel's status where an
official API allows it; every other carrier works by hand (its tracking link, plus
Arrived and Picked up in the app or in Telegram). Nothing here is required: with no keys,
Česká pošta is still automatic and the rest are manual.

| Carrier | How | Needs |
|---|---|---|
| Česká pošta (and Balíkovna) | its public B2C tracking service (`b2c.cpost.cz`, JSON, no key) | nothing |
| Zásilkovna / Packeta | the official Packeta API (`packetTracking`, `packetStatus`) | `PACKETA_API_PASSWORD` |
| DHL | DHL's Shipment Tracking – Unified API (free plan: 250 calls a day, 1 every 5 s) | `DHL_API_KEY` |
| PPL, DPD, GLS, other | manual: their tracking APIs are for business customers with a contract | — |

How it runs: osbot calls `POST /api/internal/osbot/parcels/refresh` once a minute; web
checks the parcels whose next check has come (every 30 min while one is moving, hourly
then every 3 h as it goes quiet, at least an hour apart for DHL, backing off after
failures; never after it's delivered or 30 days old), at most one per carrier and five a
round, 8 s timeout each. Keys live on web only; osbot needs nothing new. A changed status
goes to Telegram once (`osbot_deliveries` kind `parcel`). Migrations `0089_parcels` and
`0090_parcels_rls` (the numbers may differ after a merge) add the tables and the kind.

1. **Packeta (optional).** Sign in at [client.packeta.com](https://client.packeta.com) with
   a Packeta sender (client) account and copy the **API password** from the client
   section's settings (the API key and password are shown together there). Packeta's documentation doesn't say whether a sender's key sees packets
   sent by others (e-shops); if it doesn't, Packeta answers "unknown packet" and the parcel
   page says so: keep using the tracking link and the manual buttons for those.
2. **DHL (optional).** At [developer.dhl.com](https://developer.dhl.com) create an app with
   the **Shipment Tracking – Unified** API and copy its **API key** (the free plan is
   enough for a person's parcels).
3. On the server:
   ```sh
   nano /opt/anwar-os/repo/infra/.env
   # optional: PACKETA_API_PASSWORD=...
   # optional: DHL_API_KEY=...
   dc up -d web
   ```
4. Check: **Track a parcel** with a real number. A tracked carrier shows "From <source> ·
   checked just now" under the buttons; a manual one says why ("Automatic tracking needs
   PACKETA_API_PASSWORD on the server."). In Telegram `/parcels` lists them, and sending
   osbot a tracking number offers **📦 Parcel**.
