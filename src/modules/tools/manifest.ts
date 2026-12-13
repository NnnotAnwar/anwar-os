import { Calculator, Sigma } from "@/components/icons"
import { defineModule } from "@/core/module"

// Pure client-side math: no tables, no server actions. The same calculators are
// public at /tools; saved results (phase 3) will add the first table, tools_*.
export const tools = defineModule({
  id: "tools",
  name: "Tools",
  description: "Calculators: arithmetic and statistics.",
  icon: Calculator,
  nav: [{ label: "Tools", href: "/app/tools" }],
  tagline: "Calculators",
  shortcuts: [
    { label: "Calculator", href: "/app/tools/calculator", icon: Calculator },
    { label: "Statistics", href: "/app/tools/statistics", icon: Sigma, hint: "Mean, median, quartiles" },
  ],
  access: { demoable: true, public: true },
})
