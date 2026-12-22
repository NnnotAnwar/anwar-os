/**
 * What the site's 404 suggests, by the section of the address that wasn't
 * found. `pathname` is the visited path (`x-pathname`, set by src/proxy.ts
 * before its rewrite to /_not-found), so an unpublished article points at the
 * other articles, not at the projects.
 */
export type NotFoundHint = { text: string; link?: { href: "/writing" | "/projects"; label: string } }

export function notFoundHint(pathname: string | null | undefined): NotFoundHint {
  const section = pathname?.split("/")[1]
  if (section === "writing") {
    return {
      text: "It may have been unpublished or moved. Try the other articles or start from the beginning.",
      link: { href: "/writing", label: "See articles" },
    }
  }
  if (section === "projects") {
    return {
      text: "It may have been unpublished or moved. Try the other projects or start from the beginning.",
      link: { href: "/projects", label: "See projects" },
    }
  }
  return { text: "It may have been moved, or the address has a typo. Start from the beginning." }
}
