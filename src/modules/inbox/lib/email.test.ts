import { describe, expect, it } from "vitest"
import { parseQuickAdd } from "@/modules/calendar/lib/quick-add"
import {
  checkAttachment,
  cleanSubject,
  composeEmailItem,
  htmlToText,
  inviteLine,
  parseSenderList,
  plusTag,
  senderAllowed,
  sharedLink,
  splitForward,
  stripQuotesAndSignature,
} from "./email"

const bytes = (...parts: (string | number[])[]) =>
  new Uint8Array(parts.flatMap((p) => (typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : p)))

describe("senders", () => {
  it("reads a list of addresses, lower-cased, ignoring junk", () => {
    expect(parseSenderList(" Me@Example.com, other@mail.test;me@example.com  nope @x ")).toEqual(["me@example.com", "other@mail.test"])
    expect(parseSenderList(undefined)).toEqual([])
  })

  it("matches exactly, case-insensitively", () => {
    const list = ["me@example.com"]
    expect(senderAllowed("ME@example.com", list)).toBe(true)
    expect(senderAllowed("me@example.com.evil.test", list)).toBe(false)
    expect(senderAllowed("someone@example.com", list)).toBe(false)
    expect(senderAllowed("", list)).toBe(false)
  })

  it("reads the plus tag of the recipient", () => {
    expect(plusTag("inbox+task@anwar-os.com")).toBe("task")
    expect(plusTag("Inbox+Note@anwar-os.com")).toBe("note")
    expect(plusTag("inbox+idea@anwar-os.com")).toBe("idea")
    expect(plusTag("inbox+event@anwar-os.com")).toBeNull()
    expect(plusTag("inbox@anwar-os.com")).toBeNull()
  })
})

describe("htmlToText", () => {
  it("drops scripts, styles and tags, keeps links and line breaks", () => {
    const html = `<html><head><title>x</title><style>p{color:red}</style></head><body>
      <script>alert(1)</script><p>Hello <b>there</b>,</p><p>See <a href="https://example.com/a?b=1&amp;c=2">the doc</a>.</p>
      <ul><li>one</li><li>two</li></ul><img src="https://t.example/pixel.gif" onerror="alert(1)">Bye&nbsp;now &lt;b&gt;</body></html>`
    const text = htmlToText(html)
    expect(text).not.toMatch(/alert|color:red|<p|<img|onerror/)
    expect(text).toContain("Hello there,")
    expect(text).toContain("See the doc (https://example.com/a?b=1&c=2).")
    expect(text).toContain("• one\n• two")
    // Entities are decoded last: an escaped tag stays visible text.
    expect(text).toContain("Bye now <b>")
  })

  it("doesn't repeat a link whose text is its address, and ignores non-web links", () => {
    expect(htmlToText('<a href="https://x.dev/a">https://x.dev/a</a>')).toBe("https://x.dev/a")
    expect(htmlToText('<a href="javascript:alert(1)">click</a> <a href="mailto:a@b.c">mail</a>')).toBe("click mail")
  })

  it("hides everything after an unclosed script and drops invisible characters", () => {
    expect(htmlToText("Hi<script>alert(1)")).toBe("Hi")
    expect(htmlToText("A\u200B\u202Eb&#8203;c&#xdead;")).toBe("Abc")
  })
})

describe("forwards, quotes and signatures", () => {
  it("strips Fwd/Re prefixes from the subject", () => {
    expect(cleanSubject("Fwd: RE: Fw:  Invoice 42")).toBe("Invoice 42")
    expect(cleanSubject("Invoice")).toBe("Invoice")
  })

  it("reads a Gmail forward", () => {
    const text = [
      "Look at this one",
      "",
      "---------- Forwarded message ---------",
      "From: Jane Doe <jane@example.com>",
      "Date: Mon, 21 Dec 2026 at 14:05",
      "Subject: Lunch?",
      "To: Me <me@example.com>",
      "",
      "Lunch on Friday?",
    ].join("\n")
    expect(splitForward(text)).toEqual({
      note: "Look at this one",
      headers: { from: "Jane Doe <jane@example.com>", date: "Mon, 21 Dec 2026 at 14:05", subject: "Lunch?" },
      body: "Lunch on Friday?",
    })
  })

  it("reads an Apple Mail forward", () => {
    const text = "Begin forwarded message:\n\nFrom: \"Shop\" <orders@shop.test>\nSubject: Your order\nDate: 20 December 2026\nTo: me@example.com\n\nThanks for your order."
    const forward = splitForward(text)
    expect(forward?.headers.from).toBe('"Shop" <orders@shop.test>')
    expect(forward?.body).toBe("Thanks for your order.")
  })

  it("isn't fooled by text without a forward header", () => {
    expect(splitForward("---------- Forwarded message ---------\nno headers here")).toBeNull()
    expect(splitForward("Just a note")).toBeNull()
  })

  it("drops quoted history with its attribution, signatures and phone footers", () => {
    const text = [
      "Sounds good, see you then.",
      "",
      "-- ",
      "Jane Doe",
      "+420 777 000 000",
      "",
      "On Mon, 21 Dec 2026 at 14:05 Jane Doe <",
      "jane@example.com> wrote:",
      "> Lunch on Friday?",
      "> Jane",
    ].join("\n")
    // The quote comes after the signature here, so the quote goes first, then the signature.
    expect(stripQuotesAndSignature(text)).toEqual({ text: "Sounds good, see you then.", trimmed: true })
    expect(stripQuotesAndSignature("Call me\n\nSent from my iPhone")).toEqual({ text: "Call me", trimmed: true })
    expect(stripQuotesAndSignature("Nothing to drop")).toEqual({ text: "Nothing to drop", trimmed: false })
  })
})

describe("sharedLink", () => {
  it("takes the one link of a short email", () => {
    expect(sharedLink("worth a read https://example.com/post-1.")).toBe("https://example.com/post-1")
    expect(sharedLink("https://example.com/a\n\nhttps://example.com/a")).toBe("https://example.com/a")
  })

  it("ignores emails with several links or a lot of text", () => {
    expect(sharedLink("https://a.test/1 and https://b.test/2")).toBeNull()
    expect(sharedLink(`${"word ".repeat(80)} https://a.test/1`)).toBeNull()
    expect(sharedLink("no links")).toBeNull()
  })
})

describe("checkAttachment", () => {
  const pdf = bytes("%PDF-1.7\n...")
  const png = bytes([0x89], "PNG", [0x0d, 0x0a, 0x1a, 0x0a])
  const jpeg = bytes([0xff, 0xd8, 0xff, 0xe0])
  const heic = bytes([0, 0, 0, 24], "ftypheic")
  // With a byte-order mark, as some calendars send it.
  const ics = new TextEncoder().encode("\uFEFFBEGIN:VCALENDAR\r\nVERSION:2.0\r\n")

  it("keeps PDFs, photos and invites whose bytes match", () => {
    expect(checkAttachment("Invoice.pdf", "application/pdf", pdf)).toEqual({ ok: true, mime: "application/pdf", name: "Invoice.pdf" })
    expect(checkAttachment("photo.PNG", "image/png", png)).toMatchObject({ ok: true, mime: "image/png" })
    expect(checkAttachment("IMG_1.jpg", "image/jpg", jpeg)).toMatchObject({ ok: true, mime: "image/jpeg" })
    expect(checkAttachment("IMG_2.HEIC", "image/heic", heic)).toMatchObject({ ok: true, mime: "image/heic" })
    expect(checkAttachment("invite.ics", "text/calendar; method=REQUEST", ics)).toMatchObject({ ok: true, mime: "text/calendar" })
  })

  it("goes by the extension when the type is generic, and names unnamed files", () => {
    expect(checkAttachment("scan.pdf", "application/octet-stream", pdf)).toMatchObject({ ok: true, mime: "application/pdf" })
    expect(checkAttachment(null, "application/pdf", pdf)).toMatchObject({ ok: true, name: "attachment.pdf" })
    expect(checkAttachment("statement", "application/pdf", pdf)).toMatchObject({ ok: true, name: "statement.pdf" })
    expect(checkAttachment("../../etc/x.pdf", "application/pdf", pdf)).toMatchObject({ ok: true, name: "x.pdf" })
  })

  it("refuses other types, disguised files and empty ones", () => {
    expect(checkAttachment("a.zip", "application/zip", bytes("PK\u0003\u0004"))).toEqual({ ok: false, reason: "type" })
    expect(checkAttachment("logo.svg", "image/svg+xml", bytes("<svg/>"))).toEqual({ ok: false, reason: "type" })
    expect(checkAttachment("invoice.pdf", "application/pdf", bytes("MZ\u0090\u0000"))).toEqual({ ok: false, reason: "type" })
    expect(checkAttachment("photo.png", "image/png", jpeg)).toEqual({ ok: false, reason: "type" })
    expect(checkAttachment("x.exe", "application/octet-stream", bytes("MZ"))).toEqual({ ok: false, reason: "type" })
    expect(checkAttachment("a.pdf", "application/pdf", new Uint8Array())).toEqual({ ok: false, reason: "empty" })
  })

  it("tells HEIC and AVIF photos from videos in the same box format by their brands", () => {
    // ftyp box: size, "ftyp", major brand, minor version, compatible brands.
    const ftyp = (major: string, ...compatible: string[]) => bytes([0, 0, 0, 16 + 4 * compatible.length], `ftyp${major}`, [0, 0, 0, 0], compatible.join(""))
    const mp4 = ftyp("isom", "isom", "iso2", "avc1", "mp41")
    const mov = ftyp("qt  ", "qt  ")
    expect(checkAttachment("clip.heic", "image/heic", mp4)).toEqual({ ok: false, reason: "type" })
    expect(checkAttachment("clip.heic", "application/octet-stream", mov)).toEqual({ ok: false, reason: "type" })
    expect(checkAttachment("clip.heif", "image/heif", ftyp("mp42", "mp42", "isom"))).toEqual({ ok: false, reason: "type" })
    // Samsung and others: the generic HEIF brand first, HEIC among the compatible ones.
    expect(checkAttachment("IMG.heic", "image/heic", ftyp("mif1", "mif1", "heic"))).toMatchObject({ ok: true, mime: "image/heic" })
    expect(checkAttachment("IMG.heif", "image/heif", ftyp("heix", "mif1", "heix"))).toMatchObject({ ok: true, mime: "image/heif" })
    expect(checkAttachment("IMG.avif", "image/avif", ftyp("avif", "avif", "mif1", "miaf"))).toMatchObject({ ok: true, mime: "image/avif" })
    // AVIF behind the generic brand is AVIF, not HEIC.
    expect(checkAttachment("IMG.avif", "image/avif", ftyp("mif1", "mif1", "avif"))).toMatchObject({ ok: true, mime: "image/avif" })
    expect(checkAttachment("IMG.heic", "image/heic", ftyp("mif1", "mif1", "avif"))).toEqual({ ok: false, reason: "type" })
  })
})

describe("inviteLine", () => {
  const ics = (start: string, end: string, summary = "Team sync") =>
    ["BEGIN:VCALENDAR", "METHOD:REQUEST", "BEGIN:VEVENT", "UID:1@x", `SUMMARY:${summary}`, start, end, "END:VEVENT", "END:VCALENDAR"].join("\r\n")

  it("writes the event in the owner's zone, in a form the Event button reads", () => {
    const line = inviteLine(ics("DTSTART:20261223T130000Z", "DTEND:20261223T140000Z"), "Europe/Prague")
    expect(line).toBe("Team sync 2026-12-23 14:00-15:00")
    expect(parseQuickAdd(line!, { year: 2026, month: 12, day: 22 })).toEqual({
      title: "Team sync",
      date: { year: 2026, month: 12, day: 23 },
      time: { start: { hour: 14, minute: 0 }, end: { hour: 15, minute: 0 } },
    })
  })

  it("handles all-day events and gives up on several or none", () => {
    expect(inviteLine(ics("DTSTART;VALUE=DATE:20261224", "DTEND;VALUE=DATE:20261225", "Holiday"), "Europe/Prague")).toBe("Holiday 2026-12-24")
    const two = ics("DTSTART:20261223T130000Z", "DTEND:20261223T140000Z").replace("END:VCALENDAR", "BEGIN:VEVENT\r\nUID:2@x\r\nDTSTART:20261224T130000Z\r\nEND:VEVENT\r\nEND:VCALENDAR")
    expect(inviteLine(two, "Europe/Prague")).toBeNull()
    expect(inviteLine("BEGIN:VCALENDAR\r\nEND:VCALENDAR", "Europe/Prague")).toBeNull()
  })
})

describe("composeEmailItem", () => {
  it("puts the subject first and the plain-text body after it", () => {
    const item = composeEmailItem({ subject: "Fwd: Passport renewal", text: "Book the appointment before March.\r\n\r\nThanks", html: "<p>ignored</p>" })
    expect(item).toEqual({ text: "Passport renewal\n\nBook the appointment before March.\n\nThanks", url: null })
  })

  it("uses the HTML only when there is no plain text, as text", () => {
    const item = composeEmailItem({ subject: "News", text: null, html: "<h1>Hi</h1><p>Read <a href='https://n.test/1'>this</a> and <a href='https://n.test/2'>that</a></p><script>x()</script>" })
    expect(item.text).toBe("News\n\nHi\n\nRead this (https://n.test/1) and that (https://n.test/2)")
    expect(item.url).toBeNull()
  })

  it("keeps the link of a link share as the item's link", () => {
    const item = composeEmailItem({ subject: "Great talk", text: "https://youtube.test/watch?v=1\n\nSent from my iPhone", html: null })
    expect(item).toEqual({ text: "Great talk\n\n(Quoted replies and signature left out.)", url: "https://youtube.test/watch?v=1" })
  })

  it("says who sent a forwarded email and keeps the owner's own note", () => {
    const text = "Pay this\n\n---------- Forwarded message ---------\nFrom: Electric Co <bills@power.test>\nDate: Tue, 22 Dec 2026\nSubject: Your bill\nTo: <me@example.com>\n\nAmount due: 1 200 CZK"
    expect(composeEmailItem({ subject: "Fwd: Your bill", text, html: null }).text).toBe(
      "Your bill\nFrom Electric Co, Tue, 22 Dec 2026\n\nPay this\n\nAmount due: 1 200 CZK",
    )
  })

  it("puts an invite's event line first and adds notes about skipped attachments", () => {
    const item = composeEmailItem(
      { subject: "Invitation: Team sync", text: "Join us", html: null },
      { invite: "Team sync 2026-12-23 14:00-15:00", notes: ["📎 Not saved: a.zip (only PDFs, photos and calendar invites are kept)"] },
    )
    expect(item.text.split("\n")[0]).toBe("Team sync 2026-12-23 14:00-15:00")
    expect(item.text).toContain("Invitation: Team sync")
    expect(item.text.endsWith("📎 Not saved: a.zip (only PDFs, photos and calendar invites are kept)")).toBe(true)
  })

  it("fits the inbox's 10 000 characters and never comes out empty", () => {
    const long = composeEmailItem({ subject: "Long", text: "word ".repeat(5000), html: null })
    expect(long.text.length).toBeLessThanOrEqual(10_000)
    expect(long.text.endsWith("…")).toBe(true)
    expect(composeEmailItem({ subject: "", text: "", html: null }).text).toBe("Email")
    expect(composeEmailItem({ subject: "", text: "First line\nsecond", html: null }).text).toBe("First line\n\nsecond")
  })
})
