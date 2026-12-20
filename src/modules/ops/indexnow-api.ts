import "server-only"
import { z } from "zod"
import { internalApi, parseInput } from "@/core/internal-api"
import { INDEXNOW_SIGNATURE_HEADERS, indexNowApiSecret } from "@/lib/indexnow"
import { syncIndexNow } from "./indexnow"

// POST /api/internal/indexnow/sync { trigger: "deploy" | "content" }: run the
// IndexNow sync now and answer with what happened. Called by infra/deploy.sh
// after the new web is healthy (from inside the web container, `docker compose
// exec web node -e …`) and by web itself a few minutes after public content
// changed (lib/indexnow-queue.ts). Behind the shared internal API wrapper:
// HMAC-signed (x-indexnow-* headers) with a key derived from
// BETTER_AUTH_SECRET, acting as the site owner, and never reachable from the
// internet (Caddy answers /api/internal/* with 404). Outside production on the
// real host the sync answers { status: "skipped", reason: "disabled" }.

const syncInput = z.object({ trigger: z.enum(["deploy", "content"]) })

const indexNowRoute = internalApi({
  name: "indexnow api",
  secretEnv: "BETTER_AUTH_SECRET",
  deriveSecret: indexNowApiSecret,
  headers: INDEXNOW_SIGNATURE_HEADERS,
  maxBodyBytes: 1024,
})

export const indexNowSyncPOST = indexNowRoute(async ({ body }) => syncIndexNow(parseInput(syncInput, body).trigger))
