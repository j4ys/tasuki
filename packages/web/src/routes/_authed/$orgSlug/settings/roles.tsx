import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import type { OrgId, RoleId } from "@tasuki/domain/Ids"
import { BoardPermissions, OrgPermissions, type Permission } from "@tasuki/domain/Permissions"
import { type Role, type RoleScope, SystemRoleIds } from "@tasuki/domain/Roles"
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from "@tasuki/ui/components/alert-dialog"
import { Button } from "@tasuki/ui/components/button"
import { Checkbox } from "@tasuki/ui/components/checkbox"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from "@tasuki/ui/components/dropdown-menu"
import { FieldError } from "@tasuki/ui/components/field"
import { Input } from "@tasuki/ui/components/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from "@tasuki/ui/components/select"
import { CopyIcon, LockIcon, PlusIcon, Trash2Icon } from "lucide-react"
import { useState } from "react"
import { callApi } from "../../../../lib/api.ts"
import { errorMessage } from "../../../../lib/errors.ts"
import { isOrgAdmin } from "../../../../lib/orgs.ts"
import {
  describePermissions,
  impliedBy,
  permissionGroups,
  withImplied
} from "../../../../lib/permissions.ts"
import { useOrg } from "../../$orgSlug.tsx"

export const Route = createFileRoute("/_authed/$orgSlug/settings/roles")({
  component: RolesSettings
})

const rolesQuery = (orgId: OrgId) =>
  queryOptions({
    queryKey: ["orgs", orgId, "roles", "all"],
    queryFn: ({ signal }) =>
      callApi((client) => client.roles.list({ params: { orgId }, query: {} }), { signal })
  })

/** What a built-in role effectively grants (Owner, Admin and Board Admin get the whole catalog). */
const effectivePermissions = (role: Role): ReadonlySet<Permission> => {
  if (role.id === SystemRoleIds.owner) return new Set(OrgPermissions)
  if (role.id === SystemRoleIds.admin) {
    return new Set(OrgPermissions.filter((p) => p !== "org:delete"))
  }
  if (role.id === SystemRoleIds.boardAdmin) return new Set(BoardPermissions)
  return new Set(role.permissions)
}

/** A role being edited; `id` is undefined for one that hasn't been saved yet. */
interface Draft {
  readonly id: RoleId | undefined
  readonly scope: RoleScope
  readonly name: string
  readonly permissions: ReadonlySet<Permission>
}

const draftOf = (role: Role): Draft => ({
  id: role.id,
  scope: role.scope,
  name: role.name,
  permissions: effectivePermissions(role)
})

const sameDraft = (a: Draft, b: Draft) =>
  a.name === b.name &&
  a.permissions.size === b.permissions.size &&
  [...a.permissions].every((p) => b.permissions.has(p))

function RolesSettings() {
  const org = useOrg()
  const queryClient = useQueryClient()
  const roles = useQuery(rolesQuery(org.id))
  const [selectedId, setSelectedId] = useState<RoleId | undefined>(undefined)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [deleting, setDeleting] = useState(false)

  const all = roles.data ?? []
  // Until something is picked, show the first custom role, else Member.
  const selected =
    all.find((role) => role.id === selectedId) ??
    all.find((role) => !role.isSystem) ??
    all.find((role) => role.id === SystemRoleIds.member)
  const saved = selected ? draftOf(selected) : null
  const current = draft ?? saved

  const pick = (role: Role) => {
    setSelectedId(role.id)
    setDraft(null)
    save.reset()
  }
  const startDraft = (scope: RoleScope, base?: Draft) => {
    setDraft({
      id: undefined,
      scope,
      name: base ? `${base.name} copy` : "New role",
      permissions: base?.permissions ?? new Set<Permission>(scope === "board" ? ["board:view"] : [])
    })
    save.reset()
  }

  const refresh = () =>
    Promise.all([
      // Role names and permissions show up in orgs, members, boards and invitations.
      queryClient.invalidateQueries({ queryKey: ["orgs"] }),
      queryClient.invalidateQueries({ queryKey: ["boards"] })
    ])

  const save = useMutation({
    mutationFn: (draft: Draft) => {
      const permissions = withImplied(draft.scope, draft.permissions)
      return callApi((client) =>
        draft.id === undefined
          ? client.roles.create({
              params: { orgId: org.id },
              payload: { scope: draft.scope, name: draft.name.trim(), permissions }
            })
          : client.roles.update({
              params: { orgId: org.id, roleId: draft.id },
              payload: { name: draft.name.trim(), permissions }
            })
      )
    },
    onSuccess: async (role) => {
      await refresh()
      setSelectedId(role.id)
      setDraft(null)
    }
  })

  if (roles.isPending) return <p className="px-7 py-6 text-muted-foreground">Loading…</p>
  if (roles.isError || !current) {
    return <FieldError className="px-7 py-6">{errorMessage(roles.error)}</FieldError>
  }

  const editable = current.id === undefined || selected?.isSystem === false
  const dirty =
    draft !== null && (saved === null || current.id === undefined || !sameDraft(draft, saved))
  const toggle = (permission: Permission) => {
    const next = new Set(current.permissions)
    if (next.has(permission)) next.delete(permission)
    else next.add(permission)
    setDraft({ ...current, permissions: next })
  }

  const roleButton = (role: Role) => {
    const active = current.id === role.id
    return (
      <button
        key={role.id}
        type="button"
        aria-pressed={active}
        onClick={() => pick(role)}
        className={`flex h-7.5 w-full items-center gap-2 rounded-md px-2.5 text-left hover:bg-accent ${active ? "bg-sidebar-accent text-sidebar-accent-foreground" : ""}`}
      >
        <span className="min-w-0 flex-1 truncate">{role.name}</span>
        {role.isSystem && (
          <LockIcon
            role="img"
            aria-label="Built-in role"
            className="size-3.5 text-muted-foreground"
          />
        )}
      </button>
    )
  }
  const draftButton = (scope: RoleScope) =>
    current.id === undefined && current.scope === scope ? (
      <div className="flex h-7.5 items-center rounded-md bg-sidebar-accent px-2.5 text-sidebar-accent-foreground">
        <span className="truncate">{current.name || "New role"}</span>
      </div>
    ) : null

  return (
    <div className="flex min-h-full flex-wrap">
      <div className="flex flex-[1_0_220px] flex-col gap-[22px] border-r px-[18px] py-6 md:max-w-64">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline">
              <PlusIcon />
              New role
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuItem onSelect={() => startDraft("org")}>
              Organization role
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => startDraft("board")}>Board role</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {(["org", "board"] as const).map((scope) => (
          <div key={scope}>
            <div className="px-2.5 pb-1.5 text-xs font-medium text-muted-foreground">
              {scope === "org" ? "Organization roles" : "Board roles"}
            </div>
            {all.filter((role) => role.scope === scope).map(roleButton)}
            {draftButton(scope)}
          </div>
        ))}
      </div>

      <div className="flex min-w-0 flex-[999_1_480px] flex-col gap-5 px-9 pt-7 pb-6">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          {editable ? (
            <Input
              aria-label="Role name"
              value={current.name}
              maxLength={40}
              onChange={(e) => setDraft({ ...current, name: e.target.value })}
              className="h-10 w-65 text-lg font-semibold md:text-lg"
            />
          ) : (
            <h2 className="text-xl leading-10 font-semibold">{current.name}</h2>
          )}
          <span className="text-muted-foreground">
            {current.scope === "org" ? "Organization role" : "Board role"}
          </span>
          <span className="flex-1" />
          {!editable && (
            <Button onClick={() => startDraft(current.scope, current)}>
              <CopyIcon />
              Copy to a new role
            </Button>
          )}
          {editable && current.id !== undefined && (
            <Button
              variant="ghost"
              className="text-muted-foreground"
              onClick={() => setDeleting(true)}
            >
              <Trash2Icon />
              Delete role
            </Button>
          )}
        </div>

        {!editable && (
          <p className="flex items-center gap-[9px] text-muted-foreground">
            <LockIcon className="size-3.75" />
            Built-in roles can't be changed. Copy this one to adjust it.
          </p>
        )}

        <p
          aria-live="polite"
          className="rounded-[10px] bg-selected px-4 py-3.5 leading-[21px] text-[#FFE3A0]"
        >
          {describePermissions(current.scope, current.permissions)}
        </p>

        <div className="overflow-hidden rounded-xl border">
          {permissionGroups(current.scope).map((group) => {
            const held = new Set(withImplied(current.scope, current.permissions))
            const count = group.permissions.filter((info) => held.has(info.permission)).length
            return (
              <fieldset key={group.title} className="min-w-0 border-t first:border-t-0">
                <legend className="sr-only">{group.title}</legend>
                <div className="flex flex-wrap gap-x-5 gap-y-1 px-[18px] py-4">
                  <div aria-hidden="true" className="flex-[1_0_120px] pt-1.5">
                    <div className="font-semibold">{group.title}</div>
                    <div className="text-muted-foreground">
                      {count} of {group.permissions.length}
                    </div>
                  </div>
                  <div className="grid flex-[999_1_400px] grid-cols-[repeat(auto-fit,minmax(min(220px,100%),1fr))] gap-x-4 gap-y-1">
                    {group.permissions.map((info) => {
                      const forced =
                        current.scope === "board" && impliedBy(info.permission, current.permissions)
                      const id = `perm-${info.permission}`
                      return (
                        <label
                          key={info.permission}
                          htmlFor={id}
                          className={`flex gap-[11px] py-1.5 ${editable && !forced ? "cursor-pointer" : ""}`}
                        >
                          <Checkbox
                            id={id}
                            className="mt-0.5"
                            checked={held.has(info.permission)}
                            disabled={!editable || forced}
                            onCheckedChange={() => toggle(info.permission)}
                          />
                          <span>
                            <span className="block font-medium">{info.label}</span>
                            <span className="block text-muted-foreground">
                              {info.permission === "task:update_own" && forced
                                ? "Included in update any task"
                                : info.help}
                            </span>
                          </span>
                        </label>
                      )
                    })}
                  </div>
                </div>
              </fieldset>
            )
          })}
        </div>

        <FieldError>{save.isError && errorMessage(save.error)}</FieldError>
        {dirty && (
          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              onClick={() => {
                setDraft(null)
                save.reset()
              }}
            >
              Discard
            </Button>
            <Button
              disabled={current.name.trim() === ""}
              loading={save.isPending}
              onClick={() => save.mutate(current)}
            >
              {save.isPending
                ? "Saving…"
                : current.id === undefined
                  ? "Create role"
                  : "Save changes"}
            </Button>
          </div>
        )}
      </div>

      {selected && !selected.isSystem && (
        <DeleteRoleDialog
          orgId={org.id}
          role={selected}
          roles={all}
          canGrantAdmin={isOrgAdmin(org)}
          open={deleting}
          onOpenChange={setDeleting}
          onDeleted={async () => {
            await refresh()
            setSelectedId(undefined)
            setDraft(null)
          }}
        />
      )}
    </div>
  )
}

/**
 * Deleting asks where the role's holders go: the server only needs it when
 * the role is in use, but asking up front saves a round trip.
 */
function DeleteRoleDialog({
  orgId,
  role,
  roles,
  canGrantAdmin,
  open,
  onOpenChange,
  onDeleted
}: {
  readonly orgId: OrgId
  readonly role: Role
  readonly roles: ReadonlyArray<Role>
  readonly canGrantAdmin: boolean
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly onDeleted: () => Promise<void>
}) {
  const choices = roles.filter(
    (r) =>
      r.scope === role.scope &&
      r.id !== role.id &&
      r.id !== SystemRoleIds.owner &&
      (canGrantAdmin || r.id !== SystemRoleIds.admin)
  )
  const fallback = role.scope === "org" ? SystemRoleIds.member : SystemRoleIds.viewer
  const [replacement, setReplacement] = useState<RoleId>(fallback)

  const remove = useMutation({
    mutationFn: () =>
      callApi((client) =>
        client.roles.delete({
          params: { orgId, roleId: role.id },
          query: { replacementRoleId: replacement }
        })
      ),
    onSuccess: async () => {
      onOpenChange(false)
      await onDeleted()
    }
  })

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next)
        if (!next) remove.reset()
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete “{role.name}”?</AlertDialogTitle>
          <AlertDialogDescription>
            {role.scope === "org"
              ? "Members with this role, and pending invitations for it, move to:"
              : "Board members with this role, boards that use it as their default, and pending invitations move to:"}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <Select value={replacement} onValueChange={(value) => setReplacement(value as RoleId)}>
          <SelectTrigger aria-label="Move to role" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {choices.map((r) => (
              <SelectItem key={r.id} value={r.id}>
                {r.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <FieldError>{remove.isError && errorMessage(remove.error)}</FieldError>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <Button variant="destructive" loading={remove.isPending} onClick={() => remove.mutate()}>
            {remove.isPending ? "Deleting…" : "Delete role"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
