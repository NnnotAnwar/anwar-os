"use client"

import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { verifyMfa, type AuthFormState } from "@/core/auth-actions"
import { mfaUnreachable, useFormActionState } from "@/lib/form-action"

export function MfaForm({ next }: { next?: string }) {
  const [state, action, pending] = useFormActionState<AuthFormState>(verifyMfa, {}, mfaUnreachable)

  return (
    <form action={action} className="grid gap-4">
      {next && <input type="hidden" name="next" value={next} />}
      <div className="grid gap-1.5">
        <Label htmlFor="code">Code</Label>
        <Input
          id="code"
          name="code"
          autoComplete="one-time-code"
          spellCheck={false}
          maxLength={32}
          required
          autoFocus
          aria-invalid={state.error ? true : undefined}
          aria-describedby={state.error ? "mfa-error" : undefined}
          className="tabular-nums"
        />
      </div>
      {state.error && (
        <p id="mfa-error" role="alert" className="text-sm text-destructive">
          {state.error}{" "}
          {state.expired && (
            <Link href={next ? `/login?next=${encodeURIComponent(next)}` : "/login"} className="font-medium underline underline-offset-4">
              Sign in again
            </Link>
          )}
        </p>
      )}
      <Button type="submit" size="lg" className="h-11" disabled={pending}>
        {pending ? "Verifying…" : "Verify"}
      </Button>
    </form>
  )
}
