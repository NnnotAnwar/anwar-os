// `subscriptions/listen` and a stopping server. An MCP client (Claude Desktop
// keeps a few) holds this reply open for as long as it runs, to hear about
// changed tools. On SIGTERM Next stops accepting connections and waits for the
// open ones, so the listeners kept the old container, and the site with it,
// down until Docker killed it 30 s later. They get a handler of their own,
// closed on SIGTERM: the client asks again and finds the new server. Closing
// the main handler would also cut off a running tool call.

/** Whether the JSON-RPC body asks for a listen stream. */
export async function opensListenStream(request: Request): Promise<boolean> {
  if (request.method !== "POST") return false
  try {
    return ((await request.clone().json()) as { method?: unknown } | null)?.method === "subscriptions/listen"
  } catch {
    return false
  }
}

type Closable = { close: () => Promise<void> }
type Stops = { once: (signal: "SIGTERM" | "SIGINT", run: () => void) => unknown }

/**
 * Closes `handler` when the process is told to stop. Kept on globalThis: one
 * pair of signal listeners per process (dev reloads re-run this module), and a
 * strong reference. Aborting the request's signal instead doesn't work: the
 * Request is garbage-collected while its reply streams, and its signal with it.
 */
export function closeOnStop(handler: Closable, on: Stops = process, store: { __aosListen?: Set<Closable> } = globalThis as never): void {
  if (!store.__aosListen) {
    const handlers = (store.__aosListen = new Set())
    // Next has its own handlers, which exit the process.
    const stop = () => handlers.forEach((h) => void h.close())
    on.once("SIGTERM", stop)
    on.once("SIGINT", stop)
  }
  store.__aosListen.add(handler)
}
