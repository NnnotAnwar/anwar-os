"use client"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { signIn, type AuthFormState } from "@/core/auth-actions"
import { signInUnreachable, useFormActionState } from "@/lib/form-action"

/** Email + password. `secondary` when a passkey is the better way in on this device. */
export function LoginForm({ next, secondary = false }: { next?: string; secondary?: boolean }) {
  const [state, action, pending] = useFormActionState<AuthFormState>(signIn, {}, signInUnreachable)
  // The error is about the pair (wrong email or password), so both fields point at it.
  const invalid = state.error ? true : undefined
  const describedBy = state.error ? "login-error" : undefined

  return (
    <form action={action} className="grid gap-4">
      {next && <input type="hidden" name="next" value={next} />}
      <div className="grid gap-1.5">
        <Label htmlFor="email">Email</Label>
        {/* "webauthn" lets the browser offer saved passkeys right in this field. */}
        <Input
          id="email"
          name="email"
          type="email"
          autoComplete="username webauthn"
          defaultValue={state.email}
          required
          aria-invalid={invalid}
          aria-describedby={describedBy}
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="password">Password</Label>
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          aria-invalid={invalid}
          aria-describedby={describedBy}
        />
      </div>
      {state.error && (
        <p id="login-error" role="alert" className="arrive text-sm text-destructive">
          {state.error}
        </p>
      )}
      <Button type="submit" size="lg" variant={secondary ? "secondary" : "default"} className="h-11" disabled={pending}>
        {pending ? "Signing in…" : "Sign in"}
      </Button>
    </form>
  )
}
