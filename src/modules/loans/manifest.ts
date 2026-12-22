import { ClockCounterClockwise, Handshake, HandCoins } from "@/components/icons"
import { defineModule } from "@/core/module"

// Lent & borrowed: what the owner lent to whom (the drill, 500 CZK) and what
// they borrowed, with a reminder in Telegram (osbot) when it should come back.
// Its own small module rather than part of People: entries can name someone
// who isn't in People, it has its own list, search, "+" entry, MCP tools and
// osbot reminders; People only shows a person's open entries on their page.
// Strictly private: no public page, no sitemap or IndexNow entry, never in
// osbot's inline mode, not for demo or registered users.
export const loans = defineModule({
  id: "loans",
  name: "Lent & borrowed",
  description: "What you lent to whom and what you borrowed: things and money, with a Telegram reminder when it should come back.",
  icon: Handshake,
  nav: [{ label: "Lent & borrowed", href: "/app/loans" }],
  tagline: "What's out, what's owed",
  badge: () => import("./badge").then((b) => b.badge),
  shortcuts: [
    { label: "Borrowed", href: "/app/loans?view=borrowed", icon: HandCoins, hint: "What you have of others'" },
    { label: "Returned", href: "/app/loans?view=returned", icon: ClockCounterClockwise, hint: "The history" },
  ],
  access: { demoable: false, public: false },
  create: { label: "Lend or borrow", href: "/app/loans/new" },
  search: () => import("./search").then((m) => m.search),
  actions: () => import("./actions").then((m) => m.actions),
})
