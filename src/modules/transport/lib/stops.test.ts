import { describe, expect, it } from "vitest"
import { fixtureStops } from "./fixture"
import { fold, groupStops, nodeOf, parseStopsPage, platformsLabel, searchStops, zoneLabel } from "./stops"

const feature = (stop_id: string, stop_name: string, platform_code: string | null, zone_id = "P", location_type = 0) => ({
  type: "Feature",
  geometry: { type: "Point", coordinates: [14.4, 50.1] },
  properties: { stop_id, stop_name, platform_code, zone_id, location_type, wheelchair_boarding: 1, parent_station: null },
})

const groups = groupStops(
  parseStopsPage({
    type: "FeatureCollection",
    features: [
      feature("U360Z2P", "Malostranská", "B"),
      feature("U360Z1P", "Malostranská", "A"),
      feature("U360Z101P", "Malostranská", "1"),
      feature("U360S1", "Malostranská", null, "P", 1),
      feature("U360Z5P_270101", "Malostranská", "C"),
      feature("U1235Z1P", "Malostranské náměstí", "A"),
      feature("U19Z1P", "Bílá Hora", "A"),
      feature("U2861Z1P", "Nádraží", null, "2"),
      feature("U2862Z1P", "Nádraží", null, "P,0,B"),
      feature("U100Z1P", "Praha hl.n.", "1"),
      feature("U101Z1P", "Hlavní nádraží", "A"),
      { nonsense: true },
    ],
  }),
)

describe("the stop list", () => {
  it("reads the ASW node from an id", () => {
    expect(nodeOf("U458Z101P")).toBe(458)
    expect(nodeOf("T58005")).toBeNull()
  })

  it("groups platforms by name and node, leaving out stations and future ids", () => {
    const malostranska = groups.find((g) => g.name === "Malostranská")!
    expect(malostranska.node).toBe(360)
    expect(malostranska.platforms).toEqual([
      { id: "U360Z101P", code: "1" },
      { id: "U360Z1P", code: "A" },
      { id: "U360Z2P", code: "B" },
    ])
    expect(groups.filter((g) => g.name === "Nádraží")).toHaveLength(2)
  })

  it("reads the development fixture", () => {
    expect(groupStops(parseStopsPage(fixtureStops())).map((g) => g.name)).toContain("Anděl")
  })
})

describe("searchStops", () => {
  it("ignores accents and case", () => {
    expect(fold("  Bílá   Hora ")).toBe("bila hora")
    expect(searchStops(groups, "bila").map((g) => g.name)).toEqual(["Bílá Hora"])
  })

  it("puts the exact name first, then names starting with it", () => {
    expect(searchStops(groups, "malostranska").map((g) => g.name)).toEqual(["Malostranská"])
    expect(searchStops(groups, "Malostrans").map((g) => g.name)).toEqual(["Malostranská", "Malostranské náměstí"])
  })

  it("matches a word inside the name, and anywhere after that", () => {
    expect(searchStops(groups, "nadrazi").map((g) => g.name)).toEqual(["Nádraží", "Nádraží", "Hlavní nádraží"])
    expect(searchStops(groups, "hl.n").map((g) => g.name)).toEqual(["Praha hl.n."])
  })

  it("puts the Prague namesake first", () => {
    expect(searchStops(groups, "Nádraží")[0]!.zone).toBe("P,0,B")
  })

  it("needs two letters", () => {
    expect(searchStops(groups, "m")).toEqual([])
  })
})

describe("labels", () => {
  it("names zones and platforms", () => {
    expect(zoneLabel("P,0,B")).toBe("Prague")
    expect(zoneLabel("2,3")).toBe("Zone 2, 3")
    expect(zoneLabel("")).toBe("")
    expect(platformsLabel(["A", "B"])).toBe("Platforms A, B")
    expect(platformsLabel(["1"])).toBe("Platform 1")
    expect(platformsLabel([""])).toBe("")
  })
})
