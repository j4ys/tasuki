import { queryOptions } from "@tanstack/react-query"
import type { User } from "@tasuki/domain/Auth"
import { createAuthClient } from "better-auth/react"
import { Effect } from "effect"
import { callApi } from "./api.ts"

/** Better Auth browser client; talks to /api/auth on the same origin. */
export const authClient = createAuthClient({
  baseURL: window.location.origin,
  basePath: "/api/auth"
})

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
