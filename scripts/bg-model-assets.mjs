// Puts the background remover's engine where the browser loads it from this
// site only (no CDN; no photo leaves the device):
// - the ONNX Runtime WebAssembly build, copied from node_modules into
//   public/bg-model/<onnxruntime-web version>/
// - the portrait-matting model (MODNet, Apache-2.0), downloaded once from
//   huggingface.co at a pinned commit and checked against its sha256, into
//   public/bg-model/models/<name>/<revision>/
// The model is described in src/modules/tools/lib/background-model.json, which
// the page reads too. Run by `pnpm dev` and `pnpm build`; public/bg-model/ is
// not committed. Headers for it: next.config.ts.
import { createHash } from "node:crypto"
import { copyFileSync, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"

const require = createRequire(import.meta.url)
// transformers.js brings its own onnxruntime-web; take the files from that one.
const transformersRoot = dirname(dirname(require.resolve("@huggingface/transformers")))
const ortDist = dirname(createRequire(join(transformersRoot, "package.json")).resolve("onnxruntime-web"))
const ortVersion = JSON.parse(readFileSync(join(ortDist, "..", "package.json"), "utf8")).version

const publicDir = join(process.cwd(), "public", "bg-model")

// WebAssembly only (no WebGPU build): the plain SIMD runtime is the smallest.
const runtime = ["ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"]
let copied = 0
for (const file of runtime) {
  const target = join(publicDir, ortVersion, file)
  if (existsSync(target)) continue
  mkdirSync(dirname(target), { recursive: true })
  copyFileSync(join(ortDist, file), target)
  copied++
}

const model = JSON.parse(readFileSync(join(process.cwd(), "src", "modules", "tools", "lib", "background-model.json"), "utf8"))
const modelDir = join(publicDir, "models", model.name, model.revision)

const sha256 = (path) => createHash("sha256").update(readFileSync(path)).digest("hex")

async function download(file) {
  const target = join(modelDir, file.path)
  if (existsSync(target) && sha256(target) === file.sha256) return false
  const url = `https://huggingface.co/${model.repo}/resolve/${model.revision}/${file.path}`
  mkdirSync(dirname(target), { recursive: true })
  const partial = `${target}.part`
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) })
  if (!response.ok || !response.body) throw new Error(`${url} answered ${response.status}`)
  await pipeline(Readable.fromWeb(response.body), createWriteStream(partial))
  const actual = sha256(partial)
  if (actual !== file.sha256) {
    rmSync(partial, { force: true })
    throw new Error(`${file.path}: sha256 ${actual} doesn't match the pinned ${file.sha256}`)
  }
  renameSync(partial, target)
  return true
}

let downloaded = 0
try {
  for (const file of model.files) if (await download(file)) downloaded++
} catch (error) {
  const reason = error instanceof Error ? (error.cause instanceof Error ? `${error.message} (${error.cause.message})` : error.message) : String(error)
  console.error(
    `\nbg-model assets: couldn't download the background remover's model (${model.repo}@${model.revision.slice(0, 7)}).\n` +
      `  ${reason}\n` +
      `  It is fetched once from huggingface.co into public/bg-model/models/ — check the connection and run again.\n`,
  )
  // `pnpm dev` goes on without it (only the background remover stops working); a build must not.
  if (process.env.npm_lifecycle_event !== "dev") process.exit(1)
}

console.log(
  `bg-model assets: public/bg-model/${ortVersion} (${copied} copied, ${runtime.length - copied} already there), ` +
    `models/${model.name}/${model.revision.slice(0, 7)} (${downloaded} downloaded, ${model.files.length - downloaded} already there)`,
)
