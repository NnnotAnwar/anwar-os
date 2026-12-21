import { describe, expect, it } from "vitest"
import { isMiniAppPath, miniAppLanding, safeMiniAppNext, startTarget } from "./telegram-mini-app"

describe("isMiniAppPath", () => {
  it("matches /tg and below only", () => {
    expect(isMiniAppPath("/tg")).toBe(true)
    expect(isMiniAppPath("/tg/budget")).toBe(true)
    expect(isMiniAppPath("/tgx")).toBe(false)
    expect(isMiniAppPath("/app/tg")).toBe(false)
    expect(isMiniAppPath("/")).toBe(false)
  })
})

describe("safeMiniAppNext", () => {
  it("keeps Mini App pages", () => {
    expect(safeMiniAppNext("/tg/budget")).toBe("/tg/budget")
    expect(safeMiniAppNext("/tg/today/habits")).toBe("/tg/today/habits")
    expect(safeMiniAppNext("/tg/budget/t/01JABC")).toBe("/tg/budget/t/01JABC")
    expect(safeMiniAppNext("/tg/inbox")).toBe("/tg/inbox")
    expect(safeMiniAppNext("/tg/note")).toBe("/tg/note")
    expect(safeMiniAppNext("/tg/trip")).toBe("/tg/trip")
    expect(safeMiniAppNext("/tg/maintenance")).toBe("/tg/maintenance")
    expect(safeMiniAppNext("/tg/people")).toBe("/tg/people")
  })

  it("refuses anything else", () => {
    for (const next of ["/app", "/tg", "/tg/other", "//evil.com", "https://evil.com/tg/budget", "/tg/budget//x", "/tg/budget?x=1", "/tg/notes", "/tg/inboxes", "/tg/trips", "/tg/person", "/tg/trip?id=1", "", null]) {
      expect(safeMiniAppNext(next)).toBeNull()
    }
  })
})

describe("startTarget", () => {
  it("maps known startapp values", () => {
    expect(startTarget("budget")).toBe("/tg/budget")
    expect(startTarget("today")).toBe("/tg/today")
    expect(startTarget("habits")).toBe("/tg/today/habits")
    expect(startTarget("calendar")).toBe("/tg/today/calendar")
    expect(startTarget("inbox")).toBe("/tg/inbox")
    expect(startTarget("note")).toBe("/tg/note")
    expect(startTarget("trip")).toBe("/tg/trip")
    expect(startTarget("maintenance")).toBe("/tg/maintenance")
    expect(startTarget("people")).toBe("/tg/people")
  })

  it("ignores unknown ones", () => {
    expect(startTarget("toString")).toBeNull()
    expect(startTarget("/app")).toBeNull()
    expect(startTarget(null)).toBeNull()
  })
})

describe("miniAppLanding", () => {
  it("prefers next, then startapp, then the bot's home", () => {
    expect(miniAppLanding({ next: "/tg/today/goals", startParam: "budget", bot: "expenses" })).toBe("/tg/today/goals")
    expect(miniAppLanding({ next: "/app", startParam: "habits", bot: "expenses" })).toBe("/tg/today/habits")
    expect(miniAppLanding({ startParam: "nope", bot: "expenses" })).toBe("/tg/budget")
    expect(miniAppLanding({ startParam: "inbox", bot: "osbot" })).toBe("/tg/inbox")
    expect(miniAppLanding({ startParam: "trip", bot: "osbot" })).toBe("/tg/trip")
    expect(miniAppLanding({ startParam: "maintenance", bot: "osbot" })).toBe("/tg/maintenance")
    expect(miniAppLanding({ startParam: "people", bot: "osbot" })).toBe("/tg/people")
    expect(miniAppLanding({ next: "/tg/people", startParam: "trip" })).toBe("/tg/people")
    expect(miniAppLanding({ bot: "osbot" })).toBe("/tg/today")
    expect(miniAppLanding({})).toBe("/tg/today")
  })
})
