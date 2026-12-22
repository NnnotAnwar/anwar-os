import { NextResponse, type NextRequest } from "next/server"
import { getSessionCookie } from "better-auth/cookies"
import { contentSecurityPolicy, createNonce } from "@/core/csp"
import { isPublishedSlug } from "@/core/published-slugs"
import { publicDetailPath } from "@/lib/published-slugs"
import { isMiniAppPath, MINI_APP_PREFIX, safeMiniAppNext } from "@/lib/telegram-mini-app"

/**
 * Runs before every page (not static files, not /api):
 *
 * 1. Optimistic gate for /app: no session cookie → /login (and for the Telegram
 *    Mini Apps under /tg/…: → /tg). This only checks the cookie is present;
 *    the DAL (requireViewer) validates it against the database, and RLS is
 *    the last line.
 * 2. Content-Security-Policy with a fresh nonce. Next.js finds the nonce in the
 *    request's CSP header and adds it to its scripts; layouts read `x-nonce`.
 *    The same policy goes on the response. Other security headers (HSTS,
 *    X-Frame-Options, Permissions-Policy, ...) are set by Caddy: docs/DEPLOY.md.
 * 3. `x-pathname` on the request, for layouts that need the current page.
 * 4. /projects/<slug> and /writing/<slug> that aren't published: the site's 404
 *    page with a real 404 status. The pages stream, so their own notFound()
 *    can only send 200 + noindex (src/lib/published-slugs.ts).
 */
export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl

  if ((pathname === "/app" || pathname.startsWith("/app/")) && !getSessionCookie(request)) {
    const url = request.nextUrl.clone()
    url.search = new URLSearchParams({ next: pathname }).toString()
    url.pathname = "/login"
    return NextResponse.redirect(url)
  }

  // Telegram Mini App pages: no session cookie → /tg, which signs in with
  // Telegram (requireMiniAppViewer does the real check).
  const miniApp = isMiniAppPath(pathname)
  if (miniApp && pathname !== MINI_APP_PREFIX && !getSessionCookie(request)) {
    const url = request.nextUrl.clone()
    const next = safeMiniAppNext(pathname)
    url.search = next ? new URLSearchParams({ next }).toString() : ""
    url.pathname = MINI_APP_PREFIX
    return NextResponse.redirect(url)
  }

  const nonce = createNonce()
  const csp = contentSecurityPolicy(
    nonce,
    {
      nodeEnv: process.env.NODE_ENV,
      siteUrl: process.env.BETTER_AUTH_URL,
      s3Endpoint: process.env.S3_ENDPOINT,
      s3Bucket: process.env.S3_BUCKET,
      s3ForcePathStyle: process.env.S3_FORCE_PATH_STYLE,
    },
    // Only Mini App pages may be framed (by Telegram Web); decided by path.
    { miniApp },
  )

  const requestHeaders = new Headers(request.headers)
  requestHeaders.set("x-nonce", nonce)
  requestHeaders.set("content-security-policy", csp)
  // The page's path for server components that layouts render (the site footer
  // leaves the phone out on /tools). Set here, so a client can't send its own.
  requestHeaders.set("x-pathname", pathname)

  const detail = publicDetailPath(pathname)
  if (detail && (await isPublishedSlug(detail.kind, detail.slug)) === false) {
    // Next's built-in /_not-found route: app/not-found.tsx (the public frame)
    // with a 404. The address bar keeps the visited URL.
    const response = NextResponse.rewrite(new URL("/_not-found", request.url), { request: { headers: requestHeaders } })
    response.headers.set("content-security-policy", csp)
    return response
  }

  const response = NextResponse.next({ request: { headers: requestHeaders } })
  response.headers.set("content-security-policy", csp)
  return response
}

export const config = {
  matcher: [
    // Everything except API routes, build assets, the static PWA/metadata files,
    // the /writing feeds, generated social images (no HTML, so no CSP needed)
    // and the IndexNow key file (public/<INDEXNOW_KEY>.txt, src/lib/indexnow.ts;
    // a literal, as the matcher must be static: src/lib/indexnow.test.ts checks it).
    "/((?!api/|_next/static/|_next/image|favicon\\.ico|icon\\.svg|apple-icon\\.png|icons/|ocr/|bg-model/|sw\\.js|offline\\.html|manifest\\.webmanifest|robots\\.txt|sitemap\\.xml|feed\\.xml|writing/feed\\.xml|writing/atom\\.xml|ec15848a8983c68f452d02217e45aaef\\.txt|.*opengraph-image|.*twitter-image).*)",
  ],
}
