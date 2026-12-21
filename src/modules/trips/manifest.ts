import { CheckCircle, SuitcaseRolling } from "@/components/icons"
import { defineModule } from "@/core/module"

// Trips: dates and destinations, the plan day by day, tickets from Files, the
// ID documents to check, a packing list, the money (Budget transactions with
// the trip's tag) and the forecast; an all-day span in Calendar and osbot's
// evening-before card. Private to the owner: no public page, no sitemap entry,
// not in osbot inline mode, not for demo or registered users.
export const trips = defineModule({
  id: "trips",
  name: "Trips",
  description: "Plan a trip: the itinerary, tickets, documents to check, a packing list, the budget and the weather there.",
  icon: SuitcaseRolling,
  nav: [{ label: "Trips", href: "/app/trips" }],
  tagline: "Plan, pack, go",
  badge: () => import("./badge").then((b) => b.badge),
  shortcuts: [{ label: "Past trips", href: "/app/trips?status=done", icon: CheckCircle }],
  access: { demoable: false, public: false },
  create: { label: "New trip", href: "/app/trips/new" },
  search: () => import("./search").then((m) => m.search),
  actions: () => import("./actions").then((m) => m.actions),
})
