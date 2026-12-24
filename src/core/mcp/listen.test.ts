import { EventEmitter } from "node:events"
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server"
import { describe, expect, it, vi } from "vitest"
import { closeOnStop, opensListenStream } from "./listen"

function rpc(method: string, params: object = {}) {
  const _meta = {
    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
    "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
    "io.modelcontextprotocol/clientCapabilities": {},
  }
  return new Request("http://localhost/api/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2026-07-28", "mcp-method": method },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: { ...params, _meta } }),
  })
}

const listen = () => rpc("subscriptions/listen", { notifications: { toolsListChanged: true } })

describe("a listen stream and a stopping server", () => {
  it("ends the open streams on SIGTERM", async () => {
    const handler = createMcpHandler(() => new McpServer({ name: "t", version: "1" }, { capabilities: { tools: { listChanged: true } } }))
    const signals = new EventEmitter()
    const store = {}
    closeOnStop(handler, signals, store)
    const readers = await Promise.all([listen(), listen()].map(async (request) => (await handler.fetch(request)).body!.getReader()))
    for (const reader of readers) expect(new TextDecoder().decode((await reader.read()).value)).toContain("subscriptions/acknowledged")

    const next = readers[0]!.read()
    expect(await Promise.race([next.then(() => "ended"), new Promise((r) => setTimeout(() => r("open"), 50))])).toBe("open")
    signals.emit("SIGTERM")
    expect(new TextDecoder().decode((await next).value)).toContain('"complete"') // told it is over, then closed
    expect((await readers[0]!.read()).done).toBe(true)
    await readers[1]!.read()
    expect((await readers[1]!.read()).done).toBe(true)
  })

  it("listens for the signals once, however many requests come", () => {
    const signals = new EventEmitter()
    const store = {}
    const close = vi.fn(async () => {})
    const handler = { close }
    for (let i = 0; i < 20; i++) closeOnStop(handler, signals, store)
    expect(signals.listenerCount("SIGTERM")).toBe(1)
    signals.emit("SIGTERM")
    expect(close).toHaveBeenCalledTimes(1)
  })

  it("tells a listen request from the rest", async () => {
    const request = listen()
    expect(await opensListenStream(request)).toBe(true)
    expect(((await request.json()) as { method: string }).method).toBe("subscriptions/listen") // the body is still there
    expect(await opensListenStream(rpc("tools/call", { name: "notes_create", arguments: {} }))).toBe(false)
    expect(await opensListenStream(new Request("http://localhost/api/mcp", { method: "POST", body: "{" }))).toBe(false)
    expect(await opensListenStream(new Request("http://localhost/api/mcp"))).toBe(false)
  })
})
