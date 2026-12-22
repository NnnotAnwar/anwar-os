import { Suspense } from "react"
import Link from "next/link"
import { headers } from "next/headers"
import { notFoundHint, type NotFoundHint } from "@/components/site/not-found-hint"
import { buttonVariants } from "@/components/ui/button"

export default function PublicNotFound() {
  return (
    <div className="glass mx-auto grid w-full max-w-xl justify-items-start gap-3 rounded-xl p-6">
      <p className="text-eyebrow text-text-accent">Not found</p>
      <h1 className="text-greeting">This page isn&apos;t here</h1>
      <Suspense fallback={<Hint hint={notFoundHint(null)} />}>
        <SectionHint />
      </Suspense>
    </div>
  )
}

// The visited path, not usePathname(): an unpublished /writing/<slug> is
// rewritten to /_not-found by the proxy, which sets x-pathname first.
async function SectionHint() {
  return <Hint hint={notFoundHint((await headers()).get("x-pathname"))} />
}

function Hint({ hint }: { hint: NotFoundHint }) {
  return (
    <>
      <p className="text-meta text-muted-foreground">{hint.text}</p>
      <div className="flex flex-wrap gap-2">
        <Link href="/" className={buttonVariants({ size: "lg" })}>
          Go to the start
        </Link>
        {hint.link && (
          <Link href={hint.link.href} className={buttonVariants({ variant: "outline", size: "lg" })}>
            {hint.link.label}
          </Link>
        )}
      </div>
    </>
  )
}
