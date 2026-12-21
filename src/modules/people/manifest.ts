import { AddressBook } from "@/components/icons"
import { defineModule } from "@/core/module"

// A private personal CRM: birthdays, how to reach someone, when you last
// talked and how often you want to, gift ideas. osbot reminds of birthdays and
// nudges weekly about people you've lost touch with. Strictly private: no
// public page, no sitemap or IndexNow entry, never in osbot's inline mode, not
// for demo or registered users.
export const people = defineModule({
  id: "people",
  name: "People",
  description: "Birthdays, how to reach someone, when you last talked, gift ideas: a private address book that reminds you to stay in touch.",
  icon: AddressBook,
  nav: [{ label: "People", href: "/app/people" }],
  tagline: "Stay in touch",
  badge: () => import("./badge").then((b) => b.badge),
  access: { demoable: false, public: false },
  create: { label: "New person", href: "/app/people/new" },
  search: () => import("./search").then((m) => m.search),
  actions: () => import("./actions").then((m) => m.actions),
})
