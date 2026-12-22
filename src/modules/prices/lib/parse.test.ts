import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { availabilityOf, currencyOf, extractProduct, priceToMinor } from "./parse"

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}.html`, import.meta.url), "utf8")

describe("extractProduct", () => {
  it("reads a JSON-LD Product with one Offer, skipping breadcrumbs and related products", () => {
    expect(extractProduct(fixture("jsonld-offer"), "https://www.example.cz/sony-wh-1000xm6")).toEqual({
      title: "Sony WH-1000XM6 & case",
      imageUrl: "https://www.example.cz/img/sony-1.jpg",
      siteName: "Obchod.cz",
      priceMinor: 799000,
      currency: "CZK",
      availability: "in_stock",
      source: "json-ld",
    })
  })

  it("finds the product in @graph → mainEntity, with an AggregateOffer's low price and an ImageObject", () => {
    const product = extractProduct(fixture("jsonld-graph"), "https://shop.example.com/lamp")
    expect(product).toMatchObject({
      title: "Desk lamp with a long arm",
      imageUrl: "https://cdn.example.com/lamp.png",
      priceMinor: 4990,
      currency: "EUR",
      availability: "out_of_stock",
      source: "json-ld",
    })
  })

  it("takes the cheapest variant in stock from a ProductGroup, reading a priceSpecification", () => {
    const product = extractProduct(fixture("jsonld-offers"), "https://furniture.example.com/chair")
    expect(product).toMatchObject({ title: "Office chair", priceMinor: 549000, currency: "CZK", availability: "in_stock" })
  })

  it("falls back to product meta tags (OpenGraph), ignoring commented-out ones", () => {
    expect(extractProduct(fixture("meta-tags"), "https://www.ikea.com/cz/en/p/kallax")).toEqual({
      title: "KALLAX Shelving unit, white",
      imageUrl: "https://www.example.com/images/kallax.jpg",
      siteName: "IKEA",
      priceMinor: 149000,
      currency: "CZK",
      availability: "in_stock",
      source: "meta",
    })
  })

  it("falls back to microdata", () => {
    expect(extractProduct(fixture("microdata"), "https://shop.example.cz/rtx")).toMatchObject({
      title: "GeForce RTX 5070 12 GB",
      imageUrl: "https://shop.example.cz/img/rtx.webp",
      priceMinor: 1599000,
      currency: "CZK",
      availability: "preorder",
      source: "microdata",
    })
  })

  it("finds no price on a page without structured data: never from visible text or scripts", () => {
    expect(extractProduct(fixture("no-structured-data"), "https://shop.example.cz/mouse")).toEqual({
      title: "Wireless mouse",
      imageUrl: "",
      siteName: "",
      priceMinor: null,
      currency: null,
      availability: "unknown",
      source: null,
    })
  })

  it("keeps the product's name and picture from JSON-LD even when only the meta tags have the price", () => {
    const html = `<script type="application/ld+json">{"@type":"Product","name":"Kettle","image":"https://x.example/k.jpg"}</script>
      <meta property="og:price:amount" content="899"><meta property="og:price:currency" content="CZK">`
    expect(extractProduct(html, "https://x.example/kettle")).toMatchObject({ title: "Kettle", imageUrl: "https://x.example/k.jpg", priceMinor: 89900, source: "meta" })
  })

  it("ignores non-http images and javascript: links", () => {
    const html = `<script type="application/ld+json">{"@type":"Product","name":"X","image":"javascript:alert(1)","offers":{"price":1,"priceCurrency":"EUR"}}</script>`
    expect(extractProduct(html, "https://x.example/").imageUrl).toBe("")
  })
})

describe("priceToMinor", () => {
  it.each([
    [7990, 799000],
    ["7990.00", 799000],
    ["49.9", 4990],
    ["7 990,00", 799000],
    ["1.299,00", 129900],
    ["12 990,-", 1299000],
    // Czech shops group thousands with a dot or a space.
    ["1.299", 129900],
    ["1.299,-", 129900],
    ["12.990", 1299000],
    ["1.299 Kč", 129900],
    ["1 299,-", 129900],
    ["1 299 Kč", 129900],
    ["1.299.000", 129900000],
    // Real decimals stay decimals.
    ["12.99", 1299],
    ["0.299", 30],
    ["1299.000", 129900],
    ["1299.0000", 129900],
    ["0", null],
    ["-5", null],
    ["free", null],
    [null, null],
    [1e13, null],
  ])("%s → %s", (input, expected) => {
    expect(priceToMinor(input)).toBe(expected)
  })
})

describe("availability and currency", () => {
  it("maps schema.org and OpenGraph words", () => {
    expect(availabilityOf("https://schema.org/InStock")).toBe("in_stock")
    expect(availabilityOf("LimitedAvailability")).toBe("in_stock")
    expect(availabilityOf("instock")).toBe("in_stock")
    expect(availabilityOf("out of stock")).toBe("out_of_stock")
    expect(availabilityOf("http://schema.org/SoldOut")).toBe("out_of_stock")
    expect(availabilityOf("BackOrder")).toBe("preorder")
    expect(availabilityOf("whatever")).toBe("unknown")
    expect(availabilityOf(undefined)).toBe("unknown")
  })

  it("takes ISO codes and a few symbols", () => {
    expect(currencyOf("czk")).toBe("CZK")
    expect(currencyOf("Kč")).toBe("CZK")
    expect(currencyOf("€")).toBe("EUR")
    expect(currencyOf("crowns")).toBeNull()
  })
})
