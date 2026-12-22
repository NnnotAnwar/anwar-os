import type { AgentService, DeployOutcome } from "../schema"
import type { HostReport } from "./server"
import { readLogLines } from "./logs"

// Shape checks for ops-agent's JSON answers. The agent is a separate binary
// deployed on its own schedule, so an older or newer one, or a proxy page in
// between, can answer with something else; the Ops page renders what these
// return straight away, so they never let a malformed answer through.

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v)

/** A service as GET /services lists it, or null when the value isn't one. */
export function readService(v: unknown): AgentService | null {
  if (!isObject(v)) return null
  const { name, container, image, tag, state, health } = v
  if (typeof name !== "string" || typeof image !== "string" || typeof tag !== "string") return null
  if (typeof state !== "string" || typeof health !== "string") return null
  return { ...(v as AgentService), container: typeof container === "string" ? container : "" }
}

/** The services of a GET /services answer (malformed entries dropped), or null when it isn't one. */
export function readServices(data: unknown): AgentService[] | null {
  if (!isObject(data) || !Array.isArray(data.services)) return null
  return data.services.flatMap((s) => readService(s) ?? [])
}

/** The service in a start/stop/restart answer ({ ok, service }), or null. */
export function readControlService(data: unknown): AgentService | null {
  return isObject(data) ? readService(data.service) : null
}

/** A deploy answer, or null when it isn't one. Optional parts that don't fit are dropped. */
export function readDeployOutcome(data: unknown): DeployOutcome | null {
  if (!isObject(data) || typeof data.ok !== "boolean") return null
  const service = data.service === undefined ? undefined : readService(data.service)
  const logs = data.logs === undefined ? undefined : readLogLines({ lines: data.logs })
  return {
    ok: data.ok,
    tag: typeof data.tag === "string" ? data.tag : "",
    previous_tag: typeof data.previous_tag === "string" ? data.previous_tag : "",
    rolled_back: data.rolled_back === true,
    ...(typeof data.error === "string" ? { error: data.error } : {}),
    ...(logs ? { logs } : {}),
    seconds: typeof data.seconds === "number" && Number.isFinite(data.seconds) ? data.seconds : 0,
    ...(service ? { service } : {}),
  }
}

/** The host report of a GET /host answer, with its lists made safe, or null. */
export function readHostReport(data: unknown): HostReport | null {
  const host = isObject(data) ? data.host : null
  if (!isObject(host)) return null
  const sites = Array.isArray(host.sites) ? host.sites.filter((s): s is string => typeof s === "string") : []
  const errors = isObject(host.errors)
    ? Object.fromEntries(Object.entries(host.errors).filter((e): e is [string, string] => typeof e[1] === "string"))
    : {}
  return { ...(host as HostReport), sites, errors }
}
