import { refresh } from "next/cache"
import { headers } from "next/headers"

/**
 * Call at the end of a form's server action that returns state (see
 * useFormActionState, src/lib/form-action.ts). Without JavaScript the form is a
 * plain POST, and Next answers it with the page itself, rendered in the same
 * request. Next 16 only leaves the action phase for that render when the
 * action revalidated something; otherwise the root layout's cookies() hits an
 * invariant ("Received an underlying cookies object that does not match…") and
 * the refused sign-in became a 500 instead of its error. refresh() counts as
 * revalidating. A scripted submit carries the Next-Action header and needs no
 * page render, so it's left alone.
 */
export async function renderForNoJsPost() {
  if (!(await headers()).has("next-action")) refresh()
}
