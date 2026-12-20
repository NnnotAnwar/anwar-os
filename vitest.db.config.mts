import { fileURLToPath } from "node:url"
import { defineConfig } from "vitest/config"

// Integration tests against the Postgres from compose.yaml (`pnpm db:up`), each
// run in a fresh database of its own (db/tests/support/global-setup.ts).
// Server code can be imported too (e.g. the osbot route handlers in
// osbot-api.test.ts): "@" resolves like in the app and "server-only" is a no-op.
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "server-only": fileURLToPath(new URL("./db/tests/support/server-only.ts", import.meta.url)),
    },
  },
  test: {
    include: ["db/tests/**/*.test.ts"],
    globalSetup: ["db/tests/support/global-setup.ts"],
    fileParallelism: false,
    // Each test is dozens of round trips to a Postgres in Docker, some with
    // password hashing on top: ~0.1–2 s on an idle machine, but with other
    // work on it (a parallel `pnpm test`, builds) the same tests took 5–8 s
    // and failed on the 5 s default, without anything being wrong. The limit
    // is there to catch hangs. Same as the restore drill (infra/backup/drill.sh).
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
})
