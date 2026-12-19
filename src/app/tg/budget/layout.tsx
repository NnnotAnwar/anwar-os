import { MiniAppFrame } from "@/components/telegram/mini-app-frame"

export const metadata = { title: { absolute: "Budget · anwar.os", template: "%s · anwar.os" } }

const SECTIONS = [
  { href: "/tg/budget", label: "Add" },
  { href: "/tg/budget/month", label: "Month" },
  { href: "/tg/budget/recent", label: "Recent" },
]

/** The expense bot's Mini App: add, this month, recent transactions. */
export default function BudgetMiniAppLayout({ children }: LayoutProps<"/tg/budget">) {
  return (
    <MiniAppFrame title="Budget" fullAppHref="/app/budget" sections={SECTIONS}>
      {children}
    </MiniAppFrame>
  )
}
