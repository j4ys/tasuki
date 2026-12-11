import { useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router"
import type { AuthProvider } from "@tasuki/domain/Auth"
import { type FormEvent, useState } from "react"
import { Button, ErrorText, Field, Input } from "../components/ui.tsx"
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
      <h1 className="text-3xl font-semibold">Tasuki</h1>
      <p className="mt-1 text-neutral-500">Sign in to continue.</p>

      <div className="mt-8 flex flex-col gap-3">
        {config.isError && <p className="text-sm text-red-600">Can't reach the server.</p>}
        {providers.map((provider) => (
          <button
            key={provider}
            type="button"
            disabled={pending !== null}
            onClick={() => signInSocial(provider)}
            className="rounded-md border border-neutral-300 bg-white px-4 py-2 font-medium hover:bg-neutral-100 disabled:opacity-50"
          >
            {pending === provider ? "Redirecting…" : providerLabels[provider]}
          </button>
        ))}

        {providers.length > 0 && (
          <div className="my-2 flex items-center gap-3 text-xs text-neutral-500">
            <span className="h-px flex-1 bg-neutral-200" />
            or
            <span className="h-px flex-1 bg-neutral-200" />
          </div>
        )}

        <form onSubmit={signInPassword} className="space-y-3">
          <Field label="Username or email">
            <Input
              value={login}
              required
              autoComplete="username"
              onChange={(e) => setLogin(e.target.value)}
            />
          </Field>
          <Field label="Password">
            <Input
              type="password"
              value={password}
              required
              autoComplete="current-password"
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
          <div className="flex items-center justify-between">
            <Button type="submit" disabled={pending !== null}>
              {pending === "password" ? "Signing in…" : "Sign in"}
            </Button>
            <Link to="/forgot-password" className="text-sm text-neutral-600 underline">
              Forgot password?
            </Link>
          </div>
        </form>

        <ErrorText>{error}</ErrorText>
        <p className="mt-4 text-xs text-neutral-500">
          Password accounts are created from an invitation link.
        </p>
      </div>
    </main>
  )
}
