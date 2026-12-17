import { describe, expect, it } from "vitest"
import { footerContacts } from "./footer-contacts"

const phone = { label: "Phone", value: "+420 000 000 000", url: "tel:+420000000000" }
const email = { label: "Email", value: "me@example.com", url: "mailto:me@example.com" }
const telegram = { label: "Telegram", value: "@someone", url: "https://t.me/someone" }
const all = [email, phone, telegram]

describe("footerContacts", () => {
  it("keeps every contact outside /tools", () => {
    expect(footerContacts(all, "/")).toEqual(all)
    expect(footerContacts(all, "/cv")).toEqual(all)
    expect(footerContacts(all, "/toolsmith")).toEqual(all)
    expect(footerContacts(all, null)).toEqual(all)
  })

  it("drops the phone on /tools and its pages", () => {
    expect(footerContacts(all, "/tools")).toEqual([email, telegram])
    expect(footerContacts(all, "/tools/czech-ids")).toEqual([email, telegram])
  })

  it("spots a phone by its tel: link or by its label", () => {
    const byLabel = { label: "Telefon", value: "+420 000 000 000" }
    const byLink = { label: "Call", value: "+420 000 000 000", url: " TEL:+420000000000" }
    expect(footerContacts([byLabel, byLink, email], "/tools/ocr")).toEqual([email])
  })
})
