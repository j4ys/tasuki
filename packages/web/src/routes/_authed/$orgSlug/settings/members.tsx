import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import type { UserId } from "@tasuki/domain/Auth"
import type { RoleId } from "@tasuki/domain/Ids"
import { SystemRoleIds } from "@tasuki/domain/Roles"
import { Card } from "@tasuki/ui/components/card"
import { FieldError } from "@tasuki/ui/components/field"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from "@tasuki/ui/components/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from "@tasuki/ui/components/table"
import { UserAvatar } from "../../../../components/UserAvatar.tsx"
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
      <Card className="gap-0 py-0">
        {members.isPending && <p className="p-5 text-muted-foreground">Loading…</p>}
        {members.isError && <FieldError className="p-5">{errorMessage(members.error)}</FieldError>}
        {members.data && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-5">Person</TableHead>
                <TableHead>Email</TableHead>
                <TableHead className="pr-5">Role</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {members.data.map((member) => {
                const locked =
                  member.role.id === SystemRoleIds.owner ||
                  (member.role.id === SystemRoleIds.admin && !isAdmin)
                return (
                  <TableRow key={member.user.id}>
                    <TableCell className="pl-5">
                      <div className="flex items-center gap-2">
                        <UserAvatar
                          name={member.user.name}
                          image={member.user.image}
                          className="size-6"
                        />
                        <span className="font-medium">{member.user.name}</span>
                        {member.user.id === me?.id && (
                          <span className="text-muted-foreground">(you)</span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="text-muted-foreground">{member.user.email}</TableCell>
                    <TableCell className="pr-5">
                      {manage && !locked && roles.data ? (
                        <Select
                          value={member.role.id}
                          disabled={changeRole.isPending}
                          onValueChange={(roleId) =>
                            changeRole.mutate({ userId: member.user.id, roleId: roleId as RoleId })
                          }
                        >
                          <SelectTrigger size="sm" aria-label={`Role for ${member.user.name}`}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {assignable.map((role) => (
                              <SelectItem key={role.id} value={role.id}>
                                {role.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      ) : (
                        <span className="text-muted-foreground">{member.role.name}</span>
                      )}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        )}
      </Card>
      <FieldError>{changeRole.isError && errorMessage(changeRole.error)}</FieldError>
    </main>
  )
}
