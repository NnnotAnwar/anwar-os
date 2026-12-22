import { describe, expect, it } from "vitest"
import { profileInput } from "../schema"
import { contactHref, contactUrl } from "./contacts"

describe("contactUrl", () => {
  it.each([
    ["linkedin.com/in/jana", "https://linkedin.com/in/jana"],
    ["www.example.cz", "https://www.example.cz"],
    ["example.com?ref=cv", "https://example.com?ref=cv"],
    ["jana@example.com", "mailto:jana@example.com"],
    ["  https://example.com  ", "https://example.com"],
    ["mailto:jana@example.com", "mailto:jana@example.com"],
    ["tel:+420 123 456 789", "tel:+420 123 456 789"],
    ["", ""],
    ["just words", "just words"],
  ])("%s → %s", (typed, saved) => {
    expect(contactUrl(typed)).toBe(saved)
  })

  it("lets the profile save with a link typed without a scheme", () => {
    const parsed = profileInput.safeParse({
      fullName: "Jana",
      headline: "",
      summary: "",
      location: "",
      isPublic: true,
      contacts: [{ label: "LinkedIn", value: "jana", url: "linkedin.com/in/jana" }],
    })
    expect(parsed.success && parsed.data.contacts[0]!.url).toBe("https://linkedin.com/in/jana")
  })

  it("still rejects what can't be a link", () => {
    const parsed = profileInput.safeParse({
      fullName: "Jana",
      headline: "",
      summary: "",
      location: "",
      isPublic: true,
      contacts: [{ label: "", value: "x", url: "javascript:alert(1)" }],
    })
    expect(parsed.success).toBe(false)
  })
})

describe("contactHref", () => {
  it("makes phone numbers tappable", () => {
    expect(contactHref("tel:+420123456789")).toBe("tel:+420123456789")
    expect(contactHref("tel:+420 (123) 456-789")).toBe("tel:+420 (123) 456-789")
  })

  it("keeps web and mail links, drops anything else", () => {
    expect(contactHref("https://example.com/a")).toBe("https://example.com/a")
    expect(contactHref("mailto:jana@example.com")).toBe("mailto:jana@example.com")
    expect(contactHref("tel:javascript:alert(1)")).toBeNull()
    expect(contactHref(undefined)).toBeNull()
  })
})
