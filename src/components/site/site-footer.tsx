import { Suspense } from "react"
import { headers } from "next/headers"
import Link from "next/link"
import { connection } from "next/server"
import { contactHref } from "@/modules/cv/lib/contacts"
import { getPublicCv } from "@/modules/cv/public"
import { footerContacts } from "./footer-contacts"
import { footerLinks } from "./site-links"
import { SupportLine } from "./support"

/** Footer: contacts come from the published CV profile, so there is one place to edit them. */
export function SiteFooter() {
  return (
    <footer className="glass mx-3 mb-[calc(0.75rem+env(safe-area-inset-bottom))] grid gap-4 rounded-xl p-4 md:mx-6 md:mb-6 md:grid-cols-[minmax(0,1fr)_auto] md:p-5 print:hidden">
      <div className="grid gap-2">
        <p className="text-heading">Get in touch</p>
        <p className="text-meta text-muted-foreground">
          Job offer or project?{" "}
          <Link href="/contact" className="relative touch-target text-text-accent underline-offset-4 hover:underline">
            Write to me
          </Link>{" "}
          — I reply by email.
        </p>
        <Suspense fallback={<p className="text-meta text-muted-foreground">Loading contacts…</p>}>
          <Contacts />
        </Suspense>
        <SupportLine />
      </div>
      <div className="grid content-start gap-2 md:justify-items-end">
        <ul className="text-meta -mx-2 flex flex-wrap gap-y-0 text-muted-foreground md:mx-0 md:gap-x-3 md:gap-y-1">
          {footerLinks.map((l) => (
            <li key={l.href}>
              <Link href={l.href} className="flex min-h-11 items-center rounded-lg px-2 outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-0 md:px-0">
                {l.label}
              </Link>
            </li>
          ))}
        </ul>
        <p className="text-caption max-w-xs text-muted-foreground md:text-right">
          No tracking cookies. Page views are counted anonymously, on this server, and never if you send Do Not Track.
        </p>
        <p className="text-caption text-muted-foreground">
          anwar.os · made in Prague ·{" "}
          <Link href="/login" className="relative touch-target rounded underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">
            Sign in
          </Link>
        </p>
      </div>
    </footer>
  )
}

// The footer sits in the layout, so on client-side navigation it keeps what the
// first loaded page rendered. Crawlers load each page on its own, which is what
// the /tools phone rule is for (footerContacts).
async function Contacts() {
  await connection()
  const [cv, requestHeaders] = await Promise.all([getPublicCv(), headers()])
  const contacts = footerContacts(cv?.profile?.contacts ?? [], requestHeaders.get("x-pathname"))
  if (contacts.length === 0) {
    return (
      <p className="text-meta text-muted-foreground">
        Anonymous notes go through the{" "}
        <Link href="/feedback" className="relative touch-target text-text-accent underline-offset-4 hover:underline">
          feedback form
        </Link>
        .
      </p>
    )
  }
  return (
    <ul className="text-meta grid gap-x-4 sm:flex sm:flex-wrap sm:gap-y-1">
      {contacts.map((c) => {
        const href = contactHref(c.url ?? undefined)
        return (
          <li key={`${c.label}-${c.value}`} className="flex min-h-11 min-w-0 items-center gap-1.5 sm:min-h-0">
            {c.label && <span className="shrink-0 text-muted-foreground">{c.label}</span>}
            {href ? (
              <a
                href={href}
                className="flex min-h-11 min-w-0 items-center font-semibold wrap-anywhere text-foreground underline-offset-4 hover:text-text-accent hover:underline sm:min-h-0"
                {...(href.startsWith("http") ? { target: "_blank", rel: "noreferrer" } : {})}
              >
                {c.value}
              </a>
            ) : (
              <span className="min-w-0 font-semibold wrap-anywhere">{c.value}</span>
            )}
          </li>
        )
      })}
    </ul>
  )
}
