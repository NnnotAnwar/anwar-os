import { MiniAppFrame } from "@/components/telegram/mini-app-frame"

export const metadata = { title: { absolute: "Today · anwar.os", template: "%s · Today · anwar.os" } }

/** osbot's Mini App: the day at a glance. Sections match START_TARGETS (src/lib/telegram-mini-app.ts). */
const SECTIONS = [
  { href: "/tg/today", label: "Tasks" },
  { href: "/tg/today/calendar", label: "Calendar" },
  { href: "/tg/today/habits", label: "Habits" },
  { href: "/tg/today/goals", label: "Goals" },
]

export default function TodayMiniAppLayout({ children }: LayoutProps<"/tg/today">) {
  return (
    <MiniAppFrame title="Today" fullAppHref="/app" sections={SECTIONS}>
      {children}
    </MiniAppFrame>
  )
}
