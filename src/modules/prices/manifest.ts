import { Gift, Tag } from "@/components/icons"
import { defineModule } from "@/core/module"

// Price watch: product pages from Datart and other shops whose price is read
// from the page's structured data a few times a day (politely: robots.txt, an
// honest User-Agent, nothing that gets around a bot wall), with a history
// chart and Telegram alerts from osbot when it drops. People's gift ideas can
// be watched too. Private to the owner: no public page, no sitemap or
// IndexNow entry, nothing in osbot's inline mode, not for demo or registered users.
export const prices = defineModule({
  id: "prices",
  name: "Price watch",
  description: "Watch product prices on Datart and other shops that let bots in: price history, the lowest price, and a Telegram alert when it drops.",
  icon: Tag,
  nav: [{ label: "Price watch", href: "/app/prices" }],
  tagline: "Tell me when it drops",
  badge: () => import("./badge").then((b) => b.badge),
  shortcuts: [{ label: "Gift ideas in People", href: "/app/people", icon: Gift, hint: "Watch a gift idea's price from its person" }],
  access: { demoable: false, public: false },
  create: { label: "Watch a price", href: "/app/prices?add=1" },
  search: () => import("./search").then((m) => m.search),
  actions: () => import("./actions").then((m) => m.actions),
})
