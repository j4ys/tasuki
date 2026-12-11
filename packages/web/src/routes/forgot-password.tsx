import { createFileRoute, Link } from "@tanstack/react-router"
import { type FormEvent, useState } from "react"
import { Button, Card, ErrorText, Field, Input } from "../components/ui.tsx"
import { authClient } from "../lib/auth.ts"

export const Route = createFileRoute("/forgot-password")({
  component: ForgotPassword
})

function ForgotPassword() {
  const [email, setEmail] = useState("")
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle")
  const [error, setError] = useState<string | null>(null)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setState("sending")
    setError(null)
    const result = await authClient.requestPasswordReset({
      email: email.trim(),
      redirectTo: `${window.location.origin}/reset-password`
    })
    if (result.error) {
      setError(result.error.message ?? "Couldn't send the email. Try again.")
      setState("idle")
    } else {
      setState("sent")
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center p-8">
      <h1 className="text-2xl font-semibold">Reset your password</h1>
      <Card className="mt-6">
        {state === "sent" ? (
          <p className="text-sm">
            If an account uses <strong>{email}</strong>, we've emailed it a link to choose a new
            password. The link expires in 1 hour.
          </p>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <Field label="Email">
              <Input
                type="email"
                required
                autoFocus
                value={email}
                autoComplete="email"
                onChange={(e) => setEmail(e.target.value)}
              />
            </Field>
            <ErrorText>{error}</ErrorText>
            <Button type="submit" disabled={state === "sending"}>
              {state === "sending" ? "Sending…" : "Email me a reset link"}
            </Button>
          </form>
        )}
      </Card>
      <Link
        to="/login"
        search={{ redirect: "/" }}
        className="mt-4 text-sm text-neutral-600 underline"
      >
        Back to sign in
      </Link>
    </main>
  )
}
