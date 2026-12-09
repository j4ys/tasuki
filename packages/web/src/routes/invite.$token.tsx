import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router"
import { Button, Card, ErrorText } from "../components/ui.tsx"
import { callApi } from "../lib/api.ts"
import { authClient, meQuery } from "../lib/auth.ts"
import { errorMessage } from "../lib/errors.ts"
import { orgsQuery } from "../lib/orgs.ts"

/** The link from an invitation email. Shows who invited you, then lets you accept after signing in. */
export const Route = createFileRoute("/invite/$token")({
  component: InvitePage
})

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" })

function InvitePage() {
  const { token } = Route.useParams()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const me = useQuery(meQuery)
  const preview = useQuery({
    queryKey: ["invitation", token],
    queryFn: ({ signal }) =>
      callApi((client) => client.invitationPreview.get({ params: { token } }), { signal }),
    retry: false
  })

  const accept = useMutation({
    mutationFn: () => callApi((client) => client.invitations.accept({ params: { token } })),
    onSuccess: async (org) => {
      await queryClient.invalidateQueries({ queryKey: orgsQuery.queryKey })
      await navigate({ to: "/$orgSlug", params: { orgSlug: org.slug } })
    }
  })

  const switchAccount = async () => {
    await authClient.signOut()
    queryClient.clear()
    await navigate({ to: "/login", search: { redirect: `/invite/${token}` } })
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center p-8">
      <h1 className="text-3xl font-semibold">Tasuki</h1>
      <Card className="mt-6">
        {preview.isPending && <p className="text-sm text-neutral-500">Loading invitation…</p>}
        {preview.isError && (
          <p className="text-sm">
            This invitation link isn't valid. It may have been replaced by a newer one or revoked.
            Ask the person who invited you to send it again.
          </p>
        )}
        {preview.data && (
          <div className="space-y-4">
            <p>
              <strong>{preview.data.invitedBy}</strong> invited{" "}
              <strong>{preview.data.email}</strong> to join <strong>{preview.data.orgName}</strong>{" "}
              as {preview.data.role}.
            </p>

            {preview.data.status === "expired" && (
              <p className="text-sm text-amber-700">
                This invitation expired on {dateFormat.format(preview.data.expiresAt)}. Ask{" "}
                {preview.data.invitedBy} to resend it.
              </p>
            )}
            {(preview.data.status === "accepted" || preview.data.status === "revoked") && (
              <p className="text-sm text-neutral-600">This invitation is no longer valid.</p>
            )}

            {preview.data.status === "pending" &&
              (me.data ? (
                <div className="space-y-3">
                  <p className="text-sm text-neutral-600">Signed in as {me.data.email}.</p>
                  <div className="flex gap-2">
                    <Button disabled={accept.isPending} onClick={() => accept.mutate()}>
                      {accept.isPending ? "Joining…" : `Join ${preview.data.orgName}`}
                    </Button>
                    <Button variant="ghost" onClick={switchAccount}>
                      Use another account
                    </Button>
                  </div>
                  <ErrorText>{accept.isError && errorMessage(accept.error)}</ErrorText>
                </div>
              ) : (
                <Link
                  to="/login"
                  search={{ redirect: `/invite/${token}` }}
                  className="inline-block rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-neutral-700"
                >
                  Sign in to accept
                </Link>
              ))}
          </div>
        )}
      </Card>
    </main>
  )
}
