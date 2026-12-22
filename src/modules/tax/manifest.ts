import { CalendarDays, Scales } from "@/components/icons"
import { defineModule } from "@/core/module"

// The yearly Czech income tax checklist: the papers to collect (with their
// files from Files), the questions that decide between the employer's annual
// settlement and an own return, the computed deadlines, the year's income and
// tagged candidate deductions from Budget, and a PDF for an advisor. A
// checklist, not tax advice; nothing is filed from here. Private to the owner:
// no public page, no sitemap entry, nothing in osbot's inline mode or
// IndexNow, not for demo or registered users. Reminders are Maintenance's
// (its "Tax return" chore), not a second set.
export const tax = defineModule({
  id: "tax",
  name: "Tax year",
  description: "A yearly checklist for the Czech income tax: the papers, the deadlines, income and deductions from Budget, and a PDF for an advisor.",
  icon: Scales,
  nav: [{ label: "Tax year", href: "/app/tax" }],
  tagline: "Papers for the tax return",
  shortcuts: [{ label: "Deadlines", href: "/app/tax#deadlines", icon: CalendarDays, hint: "Settlement, paper, electronic, advisor" }],
  access: { demoable: false, public: false },
  search: () => import("./search").then((m) => m.search),
  actions: () => import("./actions").then((m) => m.actions),
})
