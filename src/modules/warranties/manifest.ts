import { Hourglass, Receipt, ShieldCheck } from "@/components/icons"
import { defineModule } from "@/core/module"

// Purchases with a warranty: the receipt and other files from Files, when the
// warranty ends (24 months by default, the Czech statutory period), a claim
// log, and Telegram reminders (osbot) 30 and 7 days before it ends. Private
// to the owner: no public page, no sitemap entry, nothing in osbot's inline
// mode, not for demo or registered users.
export const warranties = defineModule({
  id: "warranties",
  name: "Warranties",
  description: "Purchases under warranty: the receipt, when it ends, claims, and Telegram reminders before it runs out.",
  icon: ShieldCheck,
  nav: [{ label: "Warranties", href: "/app/warranties" }],
  tagline: "Receipts and warranties",
  badge: () => import("./badge").then((b) => b.badge),
  shortcuts: [
    { label: "Where's the receipt?", href: "/app/warranties?find=1", icon: Receipt, hint: "Search, and the receipt opens" },
    { label: "Expired", href: "/app/warranties?view=expired", icon: Hourglass, hint: "Ended, replaced or refunded" },
  ],
  access: { demoable: false, public: false },
  create: { label: "New warranty", href: "/app/warranties/new" },
  search: () => import("./search").then((m) => m.search),
  actions: () => import("./actions").then((m) => m.actions),
})
