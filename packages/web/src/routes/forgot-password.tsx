import { createFileRoute, Link } from "@tanstack/react-router"
import { Button } from "@tasuki/ui/components/button"
import { Card, CardContent } from "@tasuki/ui/components/card"
import { Field, FieldError, FieldGroup, FieldLabel } from "@tasuki/ui/components/field"
import { Input } from "@tasuki/ui/components/input"
import { type FormEvent, useState } from "react"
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
        <CardContent>
          {state === "sent" ? (
            <p>
              If an account uses <strong>{email}</strong>, we've emailed it a link to choose a new
              password. The link expires in 1 hour.
            </p>
          ) : (
            <form onSubmit={submit}>
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="email">Email</FieldLabel>
                  <Input
                    id="email"
                    type="email"
                    required
                    autoFocus
                    value={email}
                    autoComplete="email"
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </Field>
                <FieldError>{error}</FieldError>
                <Button type="submit" className="self-start" disabled={state === "sending"}>
                  {state === "sending" ? "Sending…" : "Email me a reset link"}
                </Button>
              </FieldGroup>
            </form>
          )}
        </CardContent>
      </Card>
      <Link
        to="/login"
        search={{ redirect: "/" }}
        className="mt-4 text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
      >
        Back to sign in
      </Link>
    </main>
  )
}
