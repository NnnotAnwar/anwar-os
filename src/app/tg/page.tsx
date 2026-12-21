import { Suspense } from "react"
import { redirect } from "next/navigation"
import { getViewer } from "@/core/auth"
import { miniAppLanding } from "@/lib/telegram-mini-app"
import { SignInWaiting, TelegramSignIn } from "./telegram-sign-in"

export const metadata = { title: { absolute: "anwar.os" } }

const param = (value: string | string[] | undefined) => (typeof value === "string" ? value : undefined)

/**
 * The Mini Apps' entry page (BotFather: https://anwar-os.com/tg?startapp=budget
 * or …=today; bot buttons also use …=inbox, …=note, …=trip, …=maintenance and
 * …=people). Signed in already: straight to the page. Otherwise the client
 * part posts Telegram's initData to /api/auth/telegram/sign-in
 * (src/lib/telegram-sign-in.ts) and follows the answer.
 */
export default function TelegramEntryPage({ searchParams }: PageProps<"/tg">) {
  return (
    <main className="grid min-h-[60svh] place-items-center">
      <div className="grid w-full max-w-sm gap-4 text-center">
        <p className="font-display text-[15px] font-bold tracking-[-0.02em]">
          anwar<span className="text-text-accent">.os</span>
        </p>
        <Suspense fallback={<SignInWaiting />}>
          <Gate searchParams={searchParams} />
        </Suspense>
      </div>
    </main>
  )
}

async function Gate({ searchParams }: Pick<PageProps<"/tg">, "searchParams">) {
  const params = await searchParams
  const next = param(params.next)
  // Our own ?startapp=… (the Mini App URL set in BotFather), or the one
  // Telegram adds for t.me/<bot>?startapp=… links.
  const startapp = param(params.startapp) ?? param(params.tgWebAppStartParam)
  if (await getViewer()) redirect(miniAppLanding({ next, startParam: startapp }))
  return <TelegramSignIn next={next} startapp={startapp} />
}
