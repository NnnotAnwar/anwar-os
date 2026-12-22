import { Archive, Package } from "@/components/icons"
import { defineModule } from "@/core/module"

// Incoming parcels (Zásilkovna, Česká pošta, PPL, DPD, GLS, DHL…): a tracking
// number in, the status, history, pickup point and deadline out, with osbot
// telling you in Telegram when the status changes. Česká pošta is tracked
// automatically, Packeta and DHL with their API keys, the rest by hand
// (lib/providers). Private to the owner: no public page, no sitemap or
// IndexNow entry, nothing in osbot's inline mode, not for demo or registered users.
export const parcels = defineModule({
  id: "parcels",
  name: "Parcels",
  description: "Parcels on the way: tracking numbers, status, pickup point and deadline, with Telegram updates when they change.",
  icon: Package,
  nav: [{ label: "Parcels", href: "/app/parcels" }],
  tagline: "What's on the way",
  badge: () => import("./badge").then((b) => b.badge),
  shortcuts: [{ label: "Archive", href: "/app/parcels?view=archive", icon: Archive, hint: "Picked up and delivered" }],
  access: { demoable: false, public: false },
  create: { label: "Track a parcel", href: "/app/parcels/new" },
  widgets: [
    {
      id: "active",
      title: "Parcels",
      load: () => import("./widgets/parcels-widget").then((m) => m.ActiveParcels),
    },
  ],
  search: () => import("./search").then((m) => m.search),
  actions: () => import("./actions").then((m) => m.actions),
})
