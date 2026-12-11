import { queryOptions } from "@tanstack/react-query"
import type { BoardStatus } from "@tasuki/domain/Boards"
import type { BoardId, OrgId } from "@tasuki/domain/Ids"
import { callApi } from "./api.ts"

/** Boards in an org the signed-in user can see, by name. */
export const boardsQuery = (orgId: OrgId, status: BoardStatus = "active") =>
  queryOptions({
    queryKey: ["orgs", orgId, "boards", status],
    queryFn: ({ signal }) =>
      callApi((client) => client.boards.list({ params: { orgId }, query: { status } }), { signal }),
    staleTime: 30_000
  })

/** A board by its key, as used in URLs. Keys are stored as typed (`WEB`) but match any case. */
export const boardByKeyQuery = (orgId: OrgId, key: string) =>
  queryOptions({
    queryKey: ["orgs", orgId, "boards", "by-key", key.toUpperCase()],
    queryFn: ({ signal }) =>
      callApi((client) => client.boards.getByKey({ params: { orgId, key } }), { signal }),
    staleTime: 30_000,
    retry: false
  })

export const boardMembersQuery = (boardId: BoardId) =>
  queryOptions({
    queryKey: ["boards", boardId, "members"],
    queryFn: ({ signal }) =>
      callApi((client) => client.boardMembers.list({ params: { boardId } }), { signal })
  })

export const boardRolesQuery = (orgId: OrgId) =>
  queryOptions({
    queryKey: ["orgs", orgId, "roles", "board"],
    queryFn: ({ signal }) =>
      callApi((client) => client.roles.list({ params: { orgId }, query: { scope: "board" } }), {
        signal
      }),
    staleTime: 5 * 60_000
  })

/** Query keys to refresh after a board changes: every list and lookup in its org. */
export const boardsKey = (orgId: OrgId) => ["orgs", orgId, "boards"] as const

/**
 * Suggests a board key from its name: initials for several words ("Mobile app"
 * → "MA"), the first three letters of one word ("Website" → "WEB").
 */
export const suggestKey = (name: string) => {
  const words = name
    .normalize("NFKD")
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, "")
    .split(" ")
    .map((word) => word.replace(/^[0-9]+/, ""))
    .filter(Boolean)
  const key =
    words.length > 1 ? words.map((word) => word[0]).join("") : (words[0] ?? "").slice(0, 3)
  return key.slice(0, 10)
}
