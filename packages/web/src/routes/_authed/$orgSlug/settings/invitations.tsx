import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import type { InvitationId, RoleId } from "@tasuki/domain/Ids"
import { SystemRoleIds } from "@tasuki/domain/Roles"
import { Button } from "@tasuki/ui/components/button"
import { Card, CardContent, CardHeader, CardTitle } from "@tasuki/ui/components/card"
import { Field, FieldError, FieldLabel } from "@tasuki/ui/components/field"
import { Input } from "@tasuki/ui/components/input"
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
import { type FormEvent, useState } from "react"
import { callApi } from "../../../../lib/api.ts"
import { errorMessage } from "../../../../lib/errors.ts"
import { can, invitationsQuery, orgRolesQuery } from "../../../../lib/orgs.ts"
import { useOrg } from "../../$orgSlug.tsx"

export const Route = createFileRoute("/_authed/$orgSlug/settings/invitations")({
  component: InvitationsSettings
})

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" })

function InvitationsSettings() {
  const org = useOrg()
  const queryClient = useQueryClient()
  const allowed = can(org, "org:invite")
  const invitations = useQuery({ ...invitationsQuery(org.id), enabled: allowed })
  const roles = useQuery({ ...orgRolesQuery(org.id), enabled: allowed })
  const isAdmin = org.role.id === SystemRoleIds.owner || org.role.id === SystemRoleIds.admin

  const [email, setEmail] = useState("")
  const [roleId, setRoleId] = useState<RoleId>(SystemRoleIds.member)
  // The latest link, shown once so it can be shared if the email doesn't arrive.
  const [link, setLink] = useState<{ email: string; url: string } | null>(null)

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: invitationsQuery(org.id).queryKey })

  const invite = useMutation({
    mutationFn: () =>
      callApi((client) =>
        client.invitations.create({
          params: { orgId: org.id },
          payload: { email: email.trim(), roleId }
        })
      ),
    onSuccess: async (result) => {
      setLink({ email: result.invitation.email, url: result.url })
      setEmail("")
      await refresh()
    }
  })

  const resend = useMutation({
    mutationFn: (invitationId: InvitationId) =>
      callApi((client) => client.invitations.resend({ params: { orgId: org.id, invitationId } })),
    onSuccess: async (result) => {
      setLink({ email: result.invitation.email, url: result.url })
      await refresh()
    }
  })

  const revoke = useMutation({
    mutationFn: (invitationId: InvitationId) =>
      callApi((client) => client.invitations.revoke({ params: { orgId: org.id, invitationId } })),
    onSuccess: refresh
  })

  if (!allowed) {
    return (
      <main className="p-8">
        <p className="text-muted-foreground">You don't have permission to invite people.</p>
      </main>
    )
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    invite.mutate()
  }

  const grantable = (roles.data ?? []).filter(
    (role) => role.id !== SystemRoleIds.owner && (isAdmin || role.id !== SystemRoleIds.admin)
  )
  const now = new Date()

  return (
    <main className="max-w-3xl space-y-6 p-8">
      <h1 className="text-2xl font-semibold">Invitations</h1>

      <Card>
        <CardContent className="space-y-3">
          <form onSubmit={submit} className="flex items-end gap-3">
            <Field className="flex-1">
              <FieldLabel htmlFor="invite-email">Email</FieldLabel>
              <Input
                id="invite-email"
                type="email"
                required
                value={email}
                placeholder="name@example.com"
                onChange={(e) => setEmail(e.target.value)}
              />
            </Field>
            <Field className="w-40">
              <FieldLabel htmlFor="invite-role">Role</FieldLabel>
              <Select value={roleId} onValueChange={(value) => setRoleId(value as RoleId)}>
                <SelectTrigger id="invite-role" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {grantable.map((role) => (
                    <SelectItem key={role.id} value={role.id}>
                      {role.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Button type="submit" disabled={invite.isPending}>
              {invite.isPending ? "Sending…" : "Send invite"}
            </Button>
          </form>
          <FieldError>{invite.isError && errorMessage(invite.error)}</FieldError>
          {link && (
            <div className="rounded-md bg-muted p-3">
              <p>
                Invitation sent to <strong>{link.email}</strong>. You can also share this link with
                them directly; it's only shown once:
              </p>
              <div className="mt-2 flex gap-2">
                <Input readOnly value={link.url} onFocus={(e) => e.target.select()} />
                <Button variant="secondary" onClick={() => navigator.clipboard.writeText(link.url)}>
                  Copy
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="gap-0 pb-0">
        <CardHeader className="border-b">
          <CardTitle>Pending</CardTitle>
        </CardHeader>
        {invitations.isPending && <p className="p-5 text-muted-foreground">Loading…</p>}
        {invitations.data?.length === 0 && (
          <p className="p-5 text-muted-foreground">No pending invitations.</p>
        )}
        {invitations.data && invitations.data.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-6">Email</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Invited by</TableHead>
                <TableHead>Expires</TableHead>
                <TableHead className="pr-6">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {invitations.data.map((invitation) => {
                const expired = invitation.expiresAt <= now
                return (
                  <TableRow key={invitation.id}>
                    <TableCell className="pl-6 font-medium">{invitation.email}</TableCell>
                    <TableCell className="text-muted-foreground">{invitation.role.name}</TableCell>
                    <TableCell className="text-muted-foreground">
                      {invitation.invitedBy.name}
                    </TableCell>
                    <TableCell className={expired ? "text-amber-400" : "text-muted-foreground"}>
                      {expired ? "Expired" : dateFormat.format(invitation.expiresAt)}
                    </TableCell>
                    <TableCell className="pr-6">
                      <div className="flex justify-end gap-1">
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={resend.isPending}
                          onClick={() => resend.mutate(invitation.id)}
                        >
                          Resend
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={revoke.isPending}
                          onClick={() => revoke.mutate(invitation.id)}
                        >
                          Revoke
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        )}
      </Card>
      <FieldError>
        {(resend.isError && errorMessage(resend.error)) ||
          (revoke.isError && errorMessage(revoke.error))}
      </FieldError>
    </main>
  )
}
