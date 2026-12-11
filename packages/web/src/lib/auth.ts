import { queryOptions } from "@tanstack/react-query"
import type { User } from "@tasuki/domain/Auth"
import { usernameClient } from "better-auth/client/plugins"
import { createAuthClient } from "better-auth/react"
import { Effect } from "effect"
import { callApi } from "./api.ts"

/** Better Auth browser client; talks to /api/auth on the same origin. */
export const authClient = createAuthClient({
  baseURL: window.location.origin,
  basePath: "/api/auth",
  plugins: [usernameClient()]
})

/**
 * Password sign-in with a username or an email address. Resolves to an error
 * message, or null on success (the session cookie is then set).
 */
export const signInWithPassword = async (login: string, password: string) => {
  const identifier = login.trim()
  const result = identifier.includes("@")
    ? await authClient.signIn.email({ email: identifier, password })
    : await authClient.signIn.username({ username: identifier, password })
  if (!result.error) return null
  if (result.error.status === 401 || result.error.code?.startsWith("INVALID")) {
    return "Wrong username, email or password."
  }
  return result.error.message ?? "Sign-in failed."
}

/** The signed-in user, or null when signed out. */
export const meQuery = queryOptions({
  queryKey: ["me"],
  queryFn: ({ signal }): Promise<User | null> =>
    callApi(
      (client) => client.me.get().pipe(Effect.catchTag("Unauthorized", () => Effect.succeed(null))),
      { signal }
    ),
  staleTime: 60_000
})

export const publicConfigQuery = queryOptions({
  queryKey: ["config"],
  queryFn: ({ signal }) => callApi((client) => client.config(), { signal }),
  staleTime: Number.POSITIVE_INFINITY
})

/** Only allow same-site relative paths as post-login redirects. */
export const safeRedirect = (value: unknown): string =>
  typeof value === "string" && value.startsWith("/") && !value.startsWith("//") ? value : "/"
