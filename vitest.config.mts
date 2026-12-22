import { fileURLToPath } from "node:url"
import { defineConfig } from "vitest/config"

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    // infra/cloudflare: the Email Worker (plain TS, run here with fetch mocked).
    include: ["src/**/*.test.ts", "infra/cloudflare/**/*.test.ts"],
  },
})
