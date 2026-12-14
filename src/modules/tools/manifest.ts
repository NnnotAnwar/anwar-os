import { ArrowsLeftRight, Calculator, Money, Sigma } from "@/components/icons"
import { defineModule } from "@/core/module"

// Pure client-side math: no tables, no server actions. The same calculators are
// public at /tools; saved results (phase 3) will add the first table, tools_*.
export const tools = defineModule({
  id: "tools",
  name: "Tools",
  description: "Calculators, converters and generators: pay, currencies, passwords, PDF, images.",
  icon: Calculator,
  nav: [{ label: "Tools", href: "/app/tools" }],
  tagline: "Calculators",
  shortcuts: [
    { label: "Calculator", href: "/app/tools/calculator", icon: Calculator },
    { label: "Statistics", href: "/app/tools/statistics", icon: Sigma, hint: "Mean, median, quartiles" },
    { label: "Net salary", href: "/app/tools/czech-net-salary", icon: Money, hint: "Gross to net, Czechia" },
    { label: "Currency", href: "/app/tools/currency-converter", icon: ArrowsLeftRight, hint: "ČNB rates" },
  ],
  access: { demoable: true, public: true },
})
