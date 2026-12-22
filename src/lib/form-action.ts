import { useActionState, useMemo, useSyncExternalStore } from "react"
import { unstable_rethrow } from "next/navigation"
import type { AuthFormState } from "@/core/auth-actions"

/** What a sign-in form says when its action threw: the request didn't get through. */
export const UNREACHABLE = "Couldn't reach anwar.os. Check the connection and try again."

type FormAction<S> = (state: Awaited<S>, form: FormData) => Promise<S>
type OnThrow<S> = (state: Awaited<S>, form: FormData) => S

/**
 * A form action whose throw comes back as state instead. A server action
 * dispatched by useActionState that throws (offline, a dropped connection, a
 * stale action after a deploy) is rethrown by React to the nearest error
 * boundary: the form gave way to "Couldn't load this page" and lost what was
 * typed. redirect() and notFound() still reach the router.
 */
export function catchFormThrow<S>(action: FormAction<S>, onThrow: OnThrow<S>): FormAction<S> {
  return async (state, form) => {
    try {
      return await action(state, form)
    } catch (error) {
      unstable_rethrow(error)
      return onThrow(state, form)
    }
  }
}

const noSubscribe = () => () => {}

/**
 * useActionState for a form that also works without JavaScript, with a throw
 * shown as `onThrow`'s state. The server render (and hydration) gets the
 * server action itself: only a server action gives the form a real POST
 * target, so the form still submits before or without scripts (an action that
 * returns state there ends with renderForNoJsPost, src/lib/no-js-form.ts). Once hydrated
 * the action is wrapped by catchFormThrow. `onThrow` should be a module-level
 * function, so the wrapper isn't rebuilt on every render.
 */
export function useFormActionState<S>(action: FormAction<S>, initial: Awaited<S>, onThrow: OnThrow<S>) {
  const hydrated = useSyncExternalStore(noSubscribe, () => true, () => false)
  const caught = useMemo(() => catchFormThrow(action, onThrow), [action, onThrow])
  return useActionState(hydrated ? caught : action, initial)
}

/** The sign-in form after a throw: the typed email stays, the password never comes back. */
export function signInUnreachable(_state: AuthFormState, form: FormData): AuthFormState {
  const typed = form.get("email")
  return { error: UNREACHABLE, email: typeof typed === "string" ? typed.slice(0, 320) : undefined }
}

/** The 2FA form after a throw. */
export function mfaUnreachable(): AuthFormState {
  return { error: UNREACHABLE }
}
