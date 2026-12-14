import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Self-hosted in Docker: emit .next/standalone (server.js + traced deps only).
  // See Dockerfile and docs/DEPLOY.md.
  output: "standalone",
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  // Next's own gzip stays on (the default); the edge Caddy could compress instead.
  // `compress: false` once made a new note's editor lose focus after its first
  // save. The cause was the save re-rendering the page (fixed in
  // src/modules/notes/actions.ts), and finer chunks only exposed it.
  // Static PWA files skip src/proxy.ts (no nonce needed), so their headers live
  // here. Page CSP: src/proxy.ts. Edge headers (HSTS, X-Frame-Options, ...):
  // infra/Caddyfile. Overview: docs/DEPLOY.md, "Security headers".
  async headers() {
    return [
      {
        // Always revalidate the worker so a deploy's new version is picked up.
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self'" },
        ],
      },
      {
        // The document scanner's OCR engine (scripts/ocr-assets.mjs): a worker
        // that compiles WebAssembly and fetches its language data from here.
        // Paths carry the package version, so they never change.
        source: "/ocr/:path*",
        headers: [
          { key: "Cache-Control", value: "public, max-age=31536000, immutable" },
          { key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'" },
          { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
        ],
      },
      {
        // The background remover's engine (scripts/bg-model-assets.mjs): the
        // ONNX Runtime WebAssembly build and the matting model, loaded by its
        // worker. Paths carry the runtime version / model commit, so they never change.
        source: "/bg-model/:path*",
        headers: [
          { key: "Cache-Control", value: "public, max-age=31536000, immutable" },
          { key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'" },
          { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
        ],
      },
      {
        source: "/offline.html",
        headers: [
          {
            key: "Content-Security-Policy",
            value: "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
          },
        ],
      },
    ]
  },
  // Removed calculators (calories, compound growth): old links land on the
  // tools list instead of a 404.
  async redirects() {
    return ["/tools", "/app/tools"].flatMap((base) =>
      ["calories", "compound"].map((slug) => ({
        source: `${base}/${slug}`,
        destination: base,
        permanent: true,
      })),
    )
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
