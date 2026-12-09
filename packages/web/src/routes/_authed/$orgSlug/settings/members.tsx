import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import type { UserId } from "@tasuki/domain/Auth"
import type { RoleId } from "@tasuki/domain/Ids"
import { SystemRoleIds } from "@tasuki/domain/Roles"
import { Card, ErrorText } from "../../../../components/ui.tsx"
import { callApi } from "../../../../lib/api.ts"
import { meQuery } from "../../../../lib/auth.ts"
import { errorMessage } from "../../../../lib/errors.ts"
import { can, membersQuery, orgRolesQuery, orgsQuery } from "../../../../lib/orgs.ts"
import { useOrg } from "../../$orgSlug.tsx"

export const Route = createFileRoute("/_authed/$orgSlug/settings/members")({
  component: MembersSettings
})

function MembersSettings() {
  const org = useOrg()
  const { data: me } = useSuspenseQuery(meQuery)
  const queryClient = useQueryClient()
  const members = useQuery(membersQuery(org.id))
  const manage = can(org, "org:manage_members")
  const roles = useQuery({ ...orgRolesQuery(org.id), enabled: manage })
  const isAdmin = org.role.id === SystemRoleIds.owner || org.role.id === SystemRoleIds.admin

  const changeRole = useMutation({
    mutationFn: (input: { userId: UserId; roleId: RoleId }) =>
      callApi((client) =>
        client.members.changeRole({
          params: { orgId: org.id, userId: input.userId },
          payload: { roleId: input.roleId }
        })
      ),
    onSuccess: async (_, input) => {
      await queryClient.invalidateQueries({ queryKey: membersQuery(org.id).queryKey })
      // Changing your own role changes your permissions.
      if (input.userId === me?.id)
        await queryClient.invalidateQueries({ queryKey: orgsQuery.queryKey })
    }
  })

  // Nobody can be made owner here (that's ownership transfer), and only
  // owners/admins may hand out or take away Admin.
  const assignable = (roles.data ?? []).filter(
    (role) => role.id !== SystemRoleIds.owner && (isAdmin || role.id !== SystemRoleIds.admin)
  )

  return (
    <main className="max-w-3xl space-y-6 p-8">
      <h1 className="text-2xl font-semibold">Members</h1>
      <Card className="p-0">
        {members.isPending && <p className="p-5 text-sm text-neutral-500">Loading…</p>}
        {members.isError && (
          <p className="p-5 text-sm text-red-600">{errorMessage(members.error)}</p>
        )}
        <ul className="divide-y divide-neutral-200">
          {members.data?.map((member) => {
            const locked =
              member.role.id === SystemRoleIds.owner ||
              (member.role.id === SystemRoleIds.admin && !isAdmin)
            return (
              <li key={member.user.id} className="flex items-center gap-3 px-5 py-3">
                {member.user.image ? (
                  <img src={member.user.image} alt="" className="size-8 rounded-full" />
                ) : (
                  <span className="flex size-8 items-center justify-center rounded-full bg-neutral-200 text-sm font-medium">
                    {member.user.name.slice(0, 1).toUpperCase()}
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {member.user.name}
                    {member.user.id === me?.id && <span className="text-neutral-500"> (you)</span>}
                  </p>
                  <p className="truncate text-sm text-neutral-500">{member.user.email}</p>
                </div>
                {manage && !locked && roles.data ? (
                  <select
                    aria-label={`Role for ${member.user.name}`}
                    value={member.role.id}
                    disabled={changeRole.isPending}
                    onChange={(e) =>
                      changeRole.mutate({
                        userId: member.user.id,
                        roleId: e.target.value as RoleId
                      })
                    }
                    className="rounded-md border border-neutral-300 bg-white px-2 py-1 text-sm"
                  >
                    {assignable.map((role) => (
                      <option key={role.id} value={role.id}>
                        {role.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="text-sm text-neutral-600">{member.role.name}</span>
                )}
              </li>
            )
          })}
        </ul>
      </Card>
      <ErrorText>{changeRole.isError && errorMessage(changeRole.error)}</ErrorText>
    </main>
  )
}
