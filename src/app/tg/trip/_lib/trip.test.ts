import { describe, expect, it } from "vitest"
import type { TripStatus } from "@/modules/trips/schema"
import { dayHeading, focusDay, mapsHref, packingOpen, pickTrip, ticketsFor, tripsAhead } from "./trip"

const trip = (id: string, status: TripStatus, startsOn = "2027-05-01", endsOn = "2027-05-08") => ({ id, status, startsOn, endsOn })
const file = (name: string) => ({ id: name, name, size: 1, mime: "application/pdf" })

describe("which trip", () => {
  const list = [trip("now", "ongoing"), trip("next", "planned"), trip("later", "planned"), trip("old", "done")]

  it("shows ongoing and upcoming trips, in the module's order", () => {
    expect(tripsAhead(list).map((t) => t.id)).toEqual(["now", "next", "later"])
    expect(tripsAhead([trip("old", "done")])).toEqual([])
  })

  it("takes the one asked for, else the first", () => {
    const ahead = tripsAhead(list)
    expect(pickTrip(ahead, "later")?.id).toBe("later")
    expect(pickTrip(ahead, "old")?.id).toBe("now")
    expect(pickTrip(ahead, null)?.id).toBe("now")
    expect(pickTrip([], "x")).toBeNull()
  })
})

describe("which day", () => {
  it("is today during the trip, else the first day", () => {
    expect(focusDay(trip("a", "ongoing"), "2027-05-03")).toBe("2027-05-03")
    expect(focusDay(trip("a", "planned"), "2027-04-30")).toBe("2027-05-01")
    // Set ongoing by hand outside the dates: the nearest day.
    expect(focusDay(trip("a", "ongoing"), "2027-04-28")).toBe("2027-05-01")
    expect(focusDay(trip("a", "ongoing"), "2027-05-10")).toBe("2027-05-08")
  })

  it("is headed today, tomorrow or first day", () => {
    expect(dayHeading("2027-05-01", "2027-05-01")).toBe("Today")
    expect(dayHeading("2027-05-01", "2027-04-30")).toBe("Tomorrow")
    expect(dayHeading("2027-05-01", "2027-04-20")).toBe("First day")
  })
})

describe("packing", () => {
  it("opens the day before and on the first day", () => {
    expect(packingOpen({ startsOn: "2027-05-01" }, "2027-04-30")).toBe(true)
    expect(packingOpen({ startsOn: "2027-05-01" }, "2027-05-01")).toBe(true)
    expect(packingOpen({ startsOn: "2027-05-01" }, "2027-04-29")).toBe(false)
    expect(packingOpen({ startsOn: "2027-05-01" }, "2027-05-02")).toBe(false)
  })
})

describe("tickets for the day", () => {
  it("puts files carrying a booking reference or the date first", () => {
    const files = [file("hotel.pdf"), file("Boarding pass X7K2-PQ.pdf"), file("train 20270501.pdf"), file("A1.pdf")]
    const plan = [{ item: { bookingRef: "x7k2pq" } }, { item: { bookingRef: "A1" } }, { item: { bookingRef: "" } }]
    const { today, rest } = ticketsFor(files, plan, "2027-05-01")
    expect(today.map((f) => f.name)).toEqual(["Boarding pass X7K2-PQ.pdf", "train 20270501.pdf"])
    // Too short a reference matches nothing; the others still show.
    expect(rest.map((f) => f.name)).toEqual(["hotel.pdf", "A1.pdf"])
  })

  it("keeps every file when nothing matches", () => {
    expect(ticketsFor([file("a.pdf")], [], "2027-05-01")).toEqual({ today: [], rest: [file("a.pdf")] })
  })
})

it("links an address to the map", () => {
  expect(mapsHref("Rua Augusta 1, Lisboa")).toBe("https://www.google.com/maps/search/?api=1&query=Rua%20Augusta%201%2C%20Lisboa")
})
