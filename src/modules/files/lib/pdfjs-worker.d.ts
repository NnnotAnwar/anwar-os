// pdf.js ships no types for its worker bundle. lib/extract.ts loads it into
// the server's own thread (globalThis.pdfjsWorker), where pdf.js finds it.
declare module "pdfjs-dist/legacy/build/pdf.worker.mjs" {
  export const WorkerMessageHandler: unknown
}
