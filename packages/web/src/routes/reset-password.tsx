import { createFileRoute, Link } from "@tanstack/react-router"
import { PasswordMaxLength, PasswordMinLength } from "@tasuki/domain/Auth"
import { type FormEvent, useState } from "react"
import { Button, Card, ErrorText, Field, Input } from "../components/ui.tsx"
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
        {linkError || !token ? (
          <p className="text-sm">
            This reset link is invalid or has expired.{" "}
            <Link to="/forgot-password" className="underline">
              Request a new one
            </Link>
            .
          </p>
        ) : state === "done" ? (
          <p className="text-sm">
            Your password has been changed and you've been signed out everywhere.{" "}
            <Link to="/login" search={{ redirect: "/" }} className="underline">
              Sign in
            </Link>
            .
          </p>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <Field label="New password" hint={`At least ${PasswordMinLength} characters.`}>
              <Input
                type="password"
                required
                autoFocus
                minLength={PasswordMinLength}
                maxLength={PasswordMaxLength}
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
            <Field label="Confirm password">
              <Input
                type="password"
                required
                autoComplete="new-password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
              />
            </Field>
            <ErrorText>{error}</ErrorText>
            <Button type="submit" disabled={state === "saving"}>
              {state === "saving" ? "Saving…" : "Change password"}
            </Button>
          </form>
        )}
      </Card>
    </main>
  )
}
