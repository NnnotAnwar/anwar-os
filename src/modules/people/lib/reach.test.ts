import { describe, expect, it } from "vitest"
import { contactHref, isWebLink } from "./reach"

describe("contact links", () => {
  it("calls and writes", () => {
    expect(contactHref({ kind: "phone", value: "+420 777 123 456" })).toBe("tel:+420777123456")
    expect(contactHref({ kind: "whatsapp", value: "+420 777 123 456" })).toBe("https://wa.me/420777123456")
    expect(contactHref({ kind: "email", value: "anna@example.com" })).toBe("mailto:anna@example.com")
    expect(contactHref({ kind: "email", value: "not an email" })).toBeNull()
  })

  it("opens Telegram by handle or link, and calls a number", () => {
    expect(contactHref({ kind: "telegram", value: "@anna_n" })).toBe("https://t.me/anna_n")
    expect(contactHref({ kind: "telegram", value: "https://t.me/anna_n" })).toBe("https://t.me/anna_n")
    expect(contactHref({ kind: "telegram", value: "+420 777 123 456" })).toBe("tel:+420777123456")
    expect(contactHref({ kind: "telegram", value: "a b" })).toBeNull()
  })

  it("opens social profiles and websites", () => {
    expect(contactHref({ kind: "instagram", value: "@anna.climbs" })).toBe("https://instagram.com/anna.climbs")
    expect(contactHref({ kind: "instagram", value: "https://www.instagram.com/anna.climbs/" })).toBe("https://instagram.com/anna.climbs")
    expect(contactHref({ kind: "linkedin", value: "linkedin.com/in/anna" })).toBe("https://linkedin.com/in/anna")
    expect(contactHref({ kind: "linkedin", value: "anna-novakova" })).toBe("https://www.linkedin.com/in/anna-novakova")
    expect(contactHref({ kind: "website", value: "anna.dev" })).toBe("https://anna.dev")
    expect(contactHref({ kind: "website", value: "javascript:alert(1)" })).toBeNull()
    expect(contactHref({ kind: "other", value: "Signal: same number" })).toBeNull()
    expect(contactHref({ kind: "other", value: "https://signal.me/#p/x" })).toBe("https://signal.me/#p/x")
  })

  it("tells web links from tel: and mailto:", () => {
    expect(isWebLink("https://t.me/anna")).toBe(true)
    expect(isWebLink("tel:+420")).toBe(false)
  })
})
