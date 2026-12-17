type Contact = { label: string; value: string; url?: string | null }

/** Pages whose footer leaves the phone number out. */
const NO_PHONE_PREFIX = "/tools"

/**
 * The footer's contacts for one page. On /tools the phone is left out of the
 * HTML: search engines took it into the tool pages' snippets, where it reads as
 * the tool's own number. A contact is a phone when its link is `tel:` or its
 * label says so.
 */
export function footerContacts<T extends Contact>(contacts: readonly T[], pathname: string | null): T[] {
  const onTools = pathname === NO_PHONE_PREFIX || (pathname?.startsWith(`${NO_PHONE_PREFIX}/`) ?? false)
  if (!onTools) return [...contacts]
  return contacts.filter((c) => !isPhone(c))
}

function isPhone(c: Contact): boolean {
  return /^tel:/i.test(c.url?.trim() ?? "") || /phone|telefon|^tel\.?$/i.test(c.label.trim())
}
