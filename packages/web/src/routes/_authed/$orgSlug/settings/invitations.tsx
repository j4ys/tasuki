import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import type { InvitationId, RoleId } from "@tasuki/domain/Ids"
import { SystemRoleIds } from "@tasuki/domain/Roles"
import { type FormEvent, useState } from "react"
import { Button, Card, ErrorText, Field, Input } from "../../../../components/ui.tsx"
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
        <p className="text-neutral-500">You don't have permission to invite people.</p>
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
        <form onSubmit={submit} className="flex items-end gap-3">
          <div className="flex-1">
            <Field label="Email">
              <Input
                type="email"
                required
                value={email}
                placeholder="name@example.com"
                onChange={(e) => setEmail(e.target.value)}
              />
            </Field>
          </div>
          <Field label="Role">
            <select
              value={roleId}
              onChange={(e) => setRoleId(e.target.value as RoleId)}
              className="rounded-md border border-neutral-300 bg-white px-2 py-1.5 text-sm"
            >
              {grantable.map((role) => (
                <option key={role.id} value={role.id}>
                  {role.name}
                </option>
              ))}
            </select>
          </Field>
          <Button type="submit" disabled={invite.isPending}>
            {invite.isPending ? "Sending…" : "Send invite"}
          </Button>
        </form>
        <div className="mt-3">
          <ErrorText>{invite.isError && errorMessage(invite.error)}</ErrorText>
        </div>
        {link && (
          <div className="mt-3 rounded-md bg-neutral-50 p-3 text-sm">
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
      </Card>

      <Card className="p-0">
        <h2 className="border-b border-neutral-200 px-5 py-3 text-sm font-medium">Pending</h2>
        {invitations.isPending && <p className="p-5 text-sm text-neutral-500">Loading…</p>}
        {invitations.data?.length === 0 && (
          <p className="p-5 text-sm text-neutral-500">No pending invitations.</p>
        )}
        <ul className="divide-y divide-neutral-200">
          {invitations.data?.map((invitation) => {
            const expired = invitation.expiresAt <= now
            return (
              <li key={invitation.id} className="flex items-center gap-3 px-5 py-3 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{invitation.email}</p>
                  <p className="text-neutral-500">
                    {invitation.role.name} · invited by {invitation.invitedBy.name} ·{" "}
                    {expired ? (
                      <span className="text-amber-700">expired</span>
                    ) : (
                      `expires ${dateFormat.format(invitation.expiresAt)}`
                    )}
                  </p>
                </div>
                <Button
                  variant="secondary"
                  disabled={resend.isPending}
                  onClick={() => resend.mutate(invitation.id)}
                >
                  Resend
                </Button>
                <Button
                  variant="ghost"
                  disabled={revoke.isPending}
                  onClick={() => revoke.mutate(invitation.id)}
                >
                  Revoke
                </Button>
              </li>
            )
          })}
        </ul>
      </Card>
      <ErrorText>
        {(resend.isError && errorMessage(resend.error)) ||
          (revoke.isError && errorMessage(revoke.error))}
      </ErrorText>
    </main>
  )
}
