import { createFileRoute, Link } from "@tanstack/react-router"
import { PasswordMaxLength, PasswordMinLength } from "@tasuki/domain/Auth"
import { Button } from "@tasuki/ui/components/button"
import { Card, CardContent } from "@tasuki/ui/components/card"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel
} from "@tasuki/ui/components/field"
import { Input } from "@tasuki/ui/components/input"
import { type FormEvent, useState } from "react"
import { authClient } from "../lib/auth.ts"

/** Where the link in a password reset email lands (Better Auth adds `token` or `error`). */
export const Route = createFileRoute("/reset-password")({
  validateSearch: (search: Record<string, unknown>) => ({
    token: typeof search.token === "string" ? search.token : undefined,
    error: typeof search.error === "string" ? search.error : undefined
  }),
  component: ResetPassword
})

function ResetPassword() {
  const { token, error: linkError } = Route.useSearch()
  const [password, setPassword] = useState("")
  const [confirm, setConfirm] = useState("")
  const [state, setState] = useState<"idle" | "saving" | "done">("idle")
  const [error, setError] = useState<string | null>(null)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!token) return
    if (password !== confirm) {
      setError("The passwords don't match.")
      return
    }
    setState("saving")
    setError(null)
    const result = await authClient.resetPassword({ newPassword: password, token })
    if (result.error) {
      setError(result.error.message ?? "Couldn't reset the password.")
      setState("idle")
    } else {
      setState("done")
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center p-8">
      <h1 className="text-2xl font-semibold">Choose a new password</h1>
      <Card className="mt-6">
        <CardContent>
          {linkError || !token ? (
            <p>
              This reset link is invalid or has expired.{" "}
              <Link to="/forgot-password" className="underline underline-offset-4">
                Request a new one
              </Link>
              .
            </p>
          ) : state === "done" ? (
            <p>
              Your password has been changed and you've been signed out everywhere.{" "}
              <Link to="/login" search={{ redirect: "/" }} className="underline underline-offset-4">
                Sign in
              </Link>
              .
            </p>
          ) : (
            <form onSubmit={submit}>
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="new-password">New password</FieldLabel>
                  <Input
                    id="new-password"
                    type="password"
                    required
                    autoFocus
                    minLength={PasswordMinLength}
                    maxLength={PasswordMaxLength}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                  <FieldDescription>At least {PasswordMinLength} characters.</FieldDescription>
                </Field>
                <Field>
                  <FieldLabel htmlFor="confirm-password">Confirm password</FieldLabel>
                  <Input
                    id="confirm-password"
                    type="password"
                    required
                    autoComplete="new-password"
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                  />
                </Field>
                <FieldError>{error}</FieldError>
                <Button type="submit" className="self-start" disabled={state === "saving"}>
                  {state === "saving" ? "Saving…" : "Change password"}
                </Button>
              </FieldGroup>
            </form>
          )}
        </CardContent>
      </Card>
    </main>
  )
}
