import { describe, expect, it } from "vitest"
import { readControlService, readDeployOutcome, readHostReport, readService, readServices } from "./answers"

const web = {
  name: "web",
  container: "anwar-os-web-1",
  image: "ghcr.io/nnnotanwar/anwar-os-web",
  tag: "latest",
  state: "running",
  health: "healthy",
  exit_code: 0,
  restart_count: 0,
  protected: true,
  cpu_percent: 1.2,
  mem_bytes: 1,
  mem_limit_bytes: 2,
}

const odd = [null, undefined, "<html>", 42, [], { error: "x" }]

describe("readService", () => {
  it("passes a service through", () => {
    expect(readService(web)).toEqual(web)
  })

  it("is null for a value that isn't a service", () => {
    for (const v of odd) expect(readService(v)).toBeNull()
    expect(readService({ ...web, tag: undefined })).toBeNull()
    expect(readService({ ...web, name: 1 })).toBeNull()
  })
})

describe("readServices", () => {
  it("drops entries that aren't services", () => {
    expect(readServices({ services: [web, null, { name: "x" }], agent: { version: "1" } })).toEqual([web])
  })

  it("is null for an answer that isn't a list of services", () => {
    for (const v of odd) expect(readServices(v)).toBeNull()
    expect(readServices({ services: "nope" })).toBeNull()
    expect(readServices({ lines: [] })).toBeNull()
  })
})

describe("readControlService", () => {
  it("reads the service of a control answer", () => {
    expect(readControlService({ ok: true, service: web })).toEqual(web)
  })

  it("is null when the answer has no service", () => {
    for (const v of odd) expect(readControlService(v)).toBeNull()
    expect(readControlService({ ok: true })).toBeNull()
    expect(readControlService({ services: [web] })).toBeNull()
  })
})

describe("readDeployOutcome", () => {
  const outcome = {
    ok: true,
    tag: "abc",
    previous_tag: "old",
    rolled_back: false,
    seconds: 12.5,
    logs: [{ ts: "t", stream: "stdout", text: "ready" }],
    service: web,
  }

  it("passes a deploy answer through", () => {
    expect(readDeployOutcome(outcome)).toEqual(outcome)
  })

  it("is null for an answer that isn't a deploy outcome", () => {
    for (const v of odd) expect(readDeployOutcome(v)).toBeNull()
    expect(readDeployOutcome({ services: [web] })).toBeNull()
    expect(readDeployOutcome({ ok: "yes" })).toBeNull()
  })

  it("drops logs and a service that don't fit, and fills in what's missing", () => {
    expect(readDeployOutcome({ ok: false, logs: "boom", service: { name: "web" }, error: 5, seconds: "x" })).toEqual({
      ok: false,
      tag: "",
      previous_tag: "",
      rolled_back: false,
      seconds: 0,
    })
    expect(readDeployOutcome({ ok: false, logs: [null, { text: "x" }] })?.logs).toEqual([{ ts: "", stream: "stdout", text: "x" }])
  })
})

describe("readHostReport", () => {
  it("passes a host report through", () => {
    const host = { time: "t", uptime_seconds: 1, load: null, memory: null, disk: null, docker_disk: null, reboot: null, backup: null, sites: ["a.cz"], errors: { disk: "no" } }
    expect(readHostReport({ host, agent: { version: "1" } })).toEqual(host)
  })

  it("is null for an answer without a host", () => {
    for (const v of odd) expect(readHostReport(v)).toBeNull()
    expect(readHostReport({ host: "x" })).toBeNull()
    expect(readHostReport({ services: [] })).toBeNull()
  })

  it("makes sites and errors safe", () => {
    expect(readHostReport({ host: { sites: "a.cz", errors: ["x"] } })).toEqual({ sites: [], errors: {} })
    expect(readHostReport({ host: { sites: ["a.cz", 1], errors: { disk: "no", memory: 2 } } })).toEqual({ sites: ["a.cz"], errors: { disk: "no" } })
  })
})
