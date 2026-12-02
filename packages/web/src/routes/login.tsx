import { useQuery } from "@tanstack/react-query"
import { createFileRoute, redirect } from "@tanstack/react-router"
import type { AuthProvider } from "@tasuki/domain/Auth"
import { useState } from "react"
import { authClient, meQuery, publicConfigQuery, safeRedirect } from "../lib/auth.ts"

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
  const [pending, setPending] = useState<AuthProvider | null>(null)
  const [error, setError] = useState<string | null>(null)

  const signIn = async (provider: AuthProvider) => {
    setPending(provider)
    setError(null)
    const result = await authClient.signIn.social({ provider, callbackURL: redirectTo })
    // On success the browser navigates to the provider; we only get here on failure.
    if (result.error) {
      setError(result.error.message ?? "Sign-in failed")
      setPending(null)
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center p-8">
      <h1 className="text-3xl font-semibold">Tasuki</h1>
      <p className="mt-1 text-neutral-500">Sign in to continue.</p>

      <div className="mt-8 flex flex-col gap-3">
        {config.isPending && <p className="text-sm text-neutral-500">Loading…</p>}
        {config.isError && <p className="text-sm text-red-600">Can't reach the server.</p>}
        {config.data?.authProviders.length === 0 && (
          <p className="text-sm text-amber-700">
            No sign-in providers are configured. Set GOOGLE_CLIENT_ID / GITHUB_CLIENT_ID (and their
            secrets) in .env.
          </p>
        )}
        {config.data?.authProviders.map((provider) => (
          <button
            key={provider}
            type="button"
            disabled={pending !== null}
            onClick={() => signIn(provider)}
            className="rounded-md border border-neutral-300 bg-white px-4 py-2 font-medium hover:bg-neutral-100 disabled:opacity-50"
          >
            {pending === provider ? "Redirecting…" : providerLabels[provider]}
          </button>
        ))}
        {error && <p className="text-sm text-red-600">{error}</p>}
      </div>
    </main>
  )
}
