import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Agent worktrees are separate checkouts with their own lint runs.
    ".claude/**",
    // The OCR engine copied from node_modules (scripts/ocr-assets.mjs).
    "public/ocr/**",
    "public/bg-model/**",
  ]),
]);

export default eslintConfig;
