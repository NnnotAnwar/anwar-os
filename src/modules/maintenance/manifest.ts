import { CalendarDays, Sparkle, Wrench } from "@/components/icons"
import { defineModule } from "@/core/module"

// The recurring grown-up chores: car insurance, STK, boiler service, the tax
// return… with a schedule, a history and Telegram reminders (osbot) before
// each one is due. Private to the owner: no public page, no sitemap entry,
// nothing in osbot's inline mode, not for demo or registered users.
export const maintenance = defineModule({
  id: "maintenance",
  name: "Maintenance",
  description: "Recurring chores like car insurance, STK, boiler service and the tax return: due dates, history and Telegram reminders.",
  icon: Wrench,
  nav: [{ label: "Maintenance", href: "/app/maintenance" }],
  tagline: "The grown-up chores",
  badge: () => import("./badge").then((b) => b.badge),
  shortcuts: [
    { label: "Next 12 months", href: "/app/maintenance?view=timeline", icon: CalendarDays, hint: "What comes due when" },
    { label: "Starter templates", href: "/app/maintenance?view=templates", icon: Sparkle, hint: "STK, insurance, boiler, tax return…" },
  ],
  access: { demoable: false, public: false },
  create: { label: "New chore", href: "/app/maintenance/new" },
  widgets: [
    {
      id: "due",
      title: "Maintenance",
      load: () => import("./widgets/maintenance-widgets").then((m) => m.DueMaintenance),
    },
  ],
  search: () => import("./search").then((m) => m.search),
  actions: () => import("./actions").then((m) => m.actions),
})
