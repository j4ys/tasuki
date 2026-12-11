import type { Board } from "@tasuki/domain/Boards"
import type { BoardPermission, OrgPermission } from "@tasuki/domain/Permissions"
import type { ReactNode } from "react"
import { useOrg } from "../routes/_authed/$orgSlug.tsx"

/**
 * Whether the signed-in user holds a permission in the current org, or on a
 * board. This only shapes the UI: the server checks every request regardless.
 */
export function useCan(permission: OrgPermission): boolean
export function useCan(permission: BoardPermission, board: Board): boolean
export function useCan(permission: OrgPermission | BoardPermission, board?: Board): boolean {
  return useHeld(board).includes(permission)
}

/** The board's permissions when given one, otherwise the current org's. */
const useHeld = (board: Board | undefined): ReadonlyArray<string> => {
  const org = useOrg()
  return board ? board.permissions : org.permissions
}

type CanProps = { readonly children: ReactNode; readonly fallback?: ReactNode } & (
  | { readonly perm: OrgPermission; readonly board?: undefined }
  | { readonly perm: BoardPermission; readonly board: Board }
)

/** Renders `children` only with the permission, otherwise `fallback` (nothing by default). */
export function Can(props: CanProps) {
  const allowed = useHeld(props.board).includes(props.perm)
  return allowed ? props.children : (props.fallback ?? null)
}
