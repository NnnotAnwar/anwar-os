import { describe, expect, it } from "vitest"
import { likelyOutcome, nextAfter, skipFrom, swipeThreshold, swipeVerdict } from "./triage"

describe("likelyOutcome", () => {
  it("picks a link when there is one", () => {
    expect(likelyOutcome({ text: "", url: "https://react.dev/learn" })).toBe("link")
    expect(likelyOutcome({ text: "Read later\nabout hooks\nand effects", url: "https://react.dev" })).toBe("link")
  })

  it("reads an idea from its prefix", () => {
    expect(likelyOutcome({ text: "Idea: a habit heatmap", url: null })).toBe("idea")
    expect(likelyOutcome({ text: "idea - weekly review bot", url: null })).toBe("idea")
    expect(likelyOutcome({ text: "💡 dark mode for the CV", url: null })).toBe("idea")
    expect(likelyOutcome({ text: "Ideas are cheap", url: null })).toBe("task")
  })

  it("treats long or multi-paragraph text as a note", () => {
    expect(likelyOutcome({ text: "x ".repeat(200), url: null })).toBe("note")
    expect(likelyOutcome({ text: "Meeting\n- budget\n- hiring", url: null })).toBe("note")
  })

  it("defaults to a task", () => {
    expect(likelyOutcome({ text: "Call the bank tomorrow 10:00", url: null })).toBe("task")
    expect(likelyOutcome({ text: "Buy milk\nand bread", url: null })).toBe("task")
  })
})

describe("swipeVerdict", () => {
  it("needs about a third of the card's width, within limits", () => {
    expect(swipeThreshold(343)).toBeCloseTo(109.76)
    expect(swipeThreshold(150)).toBe(72)
    expect(swipeThreshold(900)).toBe(140)
  })

  it("answers right, left or nothing", () => {
    expect(swipeVerdict(120, 343)).toBe("right")
    expect(swipeVerdict(-120, 343)).toBe("left")
    expect(swipeVerdict(60, 343)).toBeNull()
    expect(swipeVerdict(-60, 343)).toBeNull()
    expect(swipeVerdict(0, 343)).toBeNull()
  })
})

describe("queue", () => {
  const ids = ["a", "b", "c"]

  it("moves on to the next card, or back to the previous at the end", () => {
    expect(nextAfter(ids, "a")).toBe("b")
    expect(nextAfter(ids, "c")).toBe("b")
    expect(nextAfter(["a"], "a")).toBeNull()
    expect(nextAfter(ids, "gone")).toBe("a")
  })

  it("skips round to the start", () => {
    expect(skipFrom(ids, "a")).toBe("b")
    expect(skipFrom(ids, "c")).toBe("a")
    expect(skipFrom(["a"], "a")).toBeNull()
  })
})
