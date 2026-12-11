import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import type { BoardId, InvitationId, RoleId } from "@tasuki/domain/Ids"
import { SystemRoleIds } from "@tasuki/domain/Roles"
import { Button } from "@tasuki/ui/components/button"
import { Card, CardContent, CardHeader, CardTitle } from "@tasuki/ui/components/card"
import { Checkbox } from "@tasuki/ui/components/checkbox"
import { Field, FieldError, FieldLabel, FieldLegend, FieldSet } from "@tasuki/ui/components/field"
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
import { boardRolesQuery, boardsQuery } from "../../../../lib/boards.ts"
import { errorMessage } from "../../../../lib/errors.ts"
import { can, invitationsQuery, isOrgAdmin, orgRolesQuery } from "../../../../lib/orgs.ts"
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
  const isAdmin = isOrgAdmin(org)
  // Boards the invitee can be added to: those whose members the inviter manages.
  const boards = useQuery({ ...boardsQuery(org.id), enabled: allowed })
  const boardRoles = useQuery({ ...boardRolesQuery(org.id), enabled: allowed })
  const grantableBoards = (boards.data ?? []).filter((board) =>
    board.permissions.includes("board:manage_members")
  )

  const [email, setEmail] = useState("")
  const [roleId, setRoleId] = useState<RoleId>(SystemRoleIds.member)
  const [grants, setGrants] = useState<ReadonlyMap<BoardId, RoleId>>(new Map())
  const setGrant = (boardId: BoardId, role: RoleId | null) => {
    const next = new Map(grants)
    if (role === null) next.delete(boardId)
    else next.set(boardId, role)
    setGrants(next)
  }
  // The latest link, shown once so it can be shared if the email doesn't arrive.
  const [link, setLink] = useState<{ email: string; url: string } | null>(null)

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: invitationsQuery(org.id).queryKey })

  const invite = useMutation({
    mutationFn: () =>
      callApi((client) =>
        client.invitations.create({
          params: { orgId: org.id },
          payload: {
            email: email.trim(),
            roleId,
            boards: [...grants].map(([boardId, roleId]) => ({ boardId, roleId }))
          }
        })
      ),
    onSuccess: async (result) => {
      setLink({ email: result.invitation.email, url: result.url })
      setEmail("")
      setGrants(new Map())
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
      <div className="px-7 py-6">
        <p className="text-muted-foreground">You don't have permission to invite people.</p>
      </div>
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
    <div className="max-w-3xl space-y-6 px-7 py-6">
      <Card>
        <CardContent className="space-y-3">
          <form onSubmit={submit} className="space-y-5">
            <div className="flex items-end gap-3">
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
            </div>
            {grantableBoards.length > 0 && (
              <FieldSet className="gap-2">
                <FieldLegend variant="label">Also add to boards</FieldLegend>
                {grantableBoards.map((board) => {
                  const granted = grants.get(board.id)
                  const id = `grant-${board.id}`
                  return (
                    <div key={board.id} className="flex h-7.5 items-center gap-3">
                      <Checkbox
                        id={id}
                        checked={granted !== undefined}
                        onCheckedChange={(checked) =>
                          setGrant(board.id, checked === true ? SystemRoleIds.editor : null)
                        }
                      />
                      <label htmlFor={id} className="flex-1 cursor-pointer">
                        {board.name}{" "}
                        <span className="text-muted-foreground tabular-nums">{board.key}</span>
                      </label>
                      {granted !== undefined && (
                        <Select
                          value={granted}
                          onValueChange={(value) => setGrant(board.id, value as RoleId)}
                        >
                          <SelectTrigger
                            size="sm"
                            aria-label={`Role on ${board.name}`}
                            className="w-36"
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {(boardRoles.data ?? []).map((role) => (
                              <SelectItem key={role.id} value={role.id}>
                                {role.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                    </div>
                  )
                })}
              </FieldSet>
            )}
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
                <TableHead>Boards</TableHead>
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
                      {invitation.boards.length === 0
                        ? "None"
                        : invitation.boards.map((board) => (
                            <span key={board.id} className="block">
                              {board.name} · {board.role.name}
                            </span>
                          ))}
                    </TableCell>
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
    </div>
  )
}
