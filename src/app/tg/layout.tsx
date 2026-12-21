import { Suspense } from "react"
import { headers } from "next/headers"
import { TelegramSetup } from "@/components/telegram/telegram-setup"
import { TELEGRAM_SCRIPT_SRC } from "@/lib/telegram-mini-app"

export const metadata = {
  title: { absolute: "anwar.os", template: "%s · anwar.os" },
  robots: { index: false, follow: false },
}

/**
 * The Telegram Mini Apps (/tg/budget, /tg/today, /tg/inbox, /tg/note, /tg/trip,
 * /tg/maintenance, /tg/people) and their sign-in (/tg).
 * Their own compact frame: no site header, no app sidebar or tab bar, no PWA
 * install hint or offline machinery. Only these pages load Telegram's script
 * (nonce'd, like every script under the CSP) and only these may be framed by
 * Telegram Web (src/core/csp.ts, infra/edge/sites/anwar-os.caddy.tmpl).
 *
 * Safe areas: Telegram sets --tg-safe-area-inset-* (the device's) and
 * --tg-content-safe-area-inset-* (its own header in full screen); a browser
 * has only env(safe-area-inset-*).
 */
export default function MiniAppLayout({ children }: LayoutProps<"/tg">) {
  return (
    <>
      <Suspense fallback={null}>
        <TelegramScript />
      </Suspense>
      <TelegramSetup />
      <div
        className="mx-auto w-full max-w-lg flex-1 px-4 pt-[calc(max(env(safe-area-inset-top),var(--tg-safe-area-inset-top,0px))+var(--tg-content-safe-area-inset-top,0px)+0.75rem)] pr-[calc(max(env(safe-area-inset-right),var(--tg-safe-area-inset-right,0px))+1rem)] pb-[calc(max(env(safe-area-inset-bottom),var(--tg-safe-area-inset-bottom,0px))+var(--tg-content-safe-area-inset-bottom,0px)+1rem)] pl-[calc(max(env(safe-area-inset-left),var(--tg-safe-area-inset-left,0px))+1rem)]"
      >
        {children}
      </div>
    </>
  )
}

async function TelegramScript() {
  const nonce = (await headers()).get("x-nonce") ?? undefined
  // React hoists an async script into <head>. The window's load event waits
  // for it; code that needs Telegram.WebApp earlier waits too (useWebApp()).
  return <script async src={TELEGRAM_SCRIPT_SRC} nonce={nonce} />
}
