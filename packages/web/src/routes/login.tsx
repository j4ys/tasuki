import { useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router"
import type { AuthProvider } from "@tasuki/domain/Auth"
import { Button } from "@tasuki/ui/components/button"
import { Field, FieldError, FieldGroup, FieldLabel } from "@tasuki/ui/components/field"
import { Input } from "@tasuki/ui/components/input"
import { Separator } from "@tasuki/ui/components/separator"
import { type FormEvent, useState } from "react"
import {
  authClient,
  meQuery,
  publicConfigQuery,
  safeRedirect,
  signInWithPassword
} from "../lib/auth.ts"

export const Route = createFileRoute("/login")({
  validateSearch: (search: Record<string, unknown>) => ({
    redirect: safeRedirect(search.redirect)
  }),
  beforeLoad: async ({ context, search }) => {
    const me = await context.queryClient.ensureQueryData(meQuery)
    if (me) throw redirect({ to: search.redirect })
  },
  component: Login
})

const providerLabels: Record<AuthProvider, string> = {
  google: "Continue with Google",
  github: "Continue with GitHub"
}

function Login() {
  const { redirect: redirectTo } = Route.useSearch()
  const config = useQuery(publicConfigQuery)
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [pending, setPending] = useState<AuthProvider | "password" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [login, setLogin] = useState("")
  const [password, setPassword] = useState("")

  const signInSocial = async (provider: AuthProvider) => {
    setPending(provider)
    setError(null)
    const result = await authClient.signIn.social({ provider, callbackURL: redirectTo })
    // On success the browser navigates to the provider; we only get here on failure.
    if (result.error) {
      setError(result.error.message ?? "Sign-in failed")
      setPending(null)
    }
  }

  const signInPassword = async (event: FormEvent) => {
    event.preventDefault()
    setPending("password")
    setError(null)
    const failure = await signInWithPassword(login, password)
    if (failure) {
      setError(failure)
      setPending(null)
      return
    }
    await queryClient.invalidateQueries({ queryKey: meQuery.queryKey })
    await navigate({ to: redirectTo })
  }

  const providers = config.data?.authProviders ?? []

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center p-8">
      <h1 className="text-2xl font-semibold">Tasuki</h1>
      <p className="mt-1 text-muted-foreground">Sign in to continue.</p>

      <div className="mt-8 flex flex-col gap-3">
        {config.isError && <FieldError>Can't reach the server.</FieldError>}
        {providers.map((provider) => (
          <Button
            key={provider}
            variant="outline"
            size="lg"
            disabled={pending !== null}
            loading={pending === provider}
            onClick={() => signInSocial(provider)}
          >
            {pending === provider ? "Redirecting…" : providerLabels[provider]}
          </Button>
        ))}

        {providers.length > 0 && (
          <div className="my-2 flex items-center gap-3 text-xs text-muted-foreground">
            <Separator className="flex-1" />
            or
            <Separator className="flex-1" />
          </div>
        )}

        <form onSubmit={signInPassword}>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="login">Username or email</FieldLabel>
              <Input
                id="login"
                value={login}
                required
                autoComplete="username"
                onChange={(e) => setLogin(e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="password">Password</FieldLabel>
              <Input
                id="password"
                type="password"
                value={password}
                required
                autoComplete="current-password"
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
            <div className="flex items-center justify-between">
              <Button type="submit" disabled={pending !== null} loading={pending === "password"}>
                {pending === "password" ? "Signing in…" : "Sign in"}
              </Button>
              <Link
                to="/forgot-password"
                className="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
              >
                Forgot password?
              </Link>
            </div>
          </FieldGroup>
        </form>

        <FieldError>{error}</FieldError>
        <p className="mt-4 text-xs text-muted-foreground">
          Password accounts are created from an invitation link.
        </p>
      </div>
    </main>
  )
}
