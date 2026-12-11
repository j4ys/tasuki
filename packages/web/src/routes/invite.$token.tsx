import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router"
import { PasswordMaxLength, PasswordMinLength } from "@tasuki/domain/Auth"
import { Button } from "@tasuki/ui/components/button"
import { Card, CardContent } from "@tasuki/ui/components/card"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel
} from "@tasuki/ui/components/field"
import { Input } from "@tasuki/ui/components/input"
import { type FormEvent, useState } from "react"
import { callApi } from "../lib/api.ts"
import { authClient, meQuery, signInWithPassword } from "../lib/auth.ts"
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
      callApi((client) => client.publicInvitations.preview({ params: { token } }), { signal }),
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
      <h1 className="text-2xl font-semibold">Tasuki</h1>
      <Card className="mt-6">
        <CardContent>
          {preview.isPending && <p className="text-muted-foreground">Loading invitation…</p>}
          {preview.isError && (
            <p>
              This invitation link isn't valid. It may have been replaced by a newer one or revoked.
              Ask the person who invited you to send it again.
            </p>
          )}
          {preview.data && (
            <div className="space-y-4">
              <p>
                <strong>{preview.data.invitedBy}</strong> invited{" "}
                <strong>{preview.data.email}</strong> to join{" "}
                <strong>{preview.data.orgName}</strong> as {preview.data.role}.
              </p>

              {preview.data.status === "expired" && (
                <p className="text-amber-400">
                  This invitation expired on {dateFormat.format(preview.data.expiresAt)}. Ask{" "}
                  {preview.data.invitedBy} to resend it.
                </p>
              )}
              {(preview.data.status === "accepted" || preview.data.status === "revoked") && (
                <p className="text-muted-foreground">This invitation is no longer valid.</p>
              )}

              {preview.data.status === "pending" &&
                (me.data ? (
                  <div className="space-y-3">
                    <p className="text-muted-foreground">Signed in as {me.data.email}.</p>
                    <div className="flex gap-2">
                      <Button disabled={accept.isPending} onClick={() => accept.mutate()}>
                        {accept.isPending ? "Joining…" : `Join ${preview.data.orgName}`}
                      </Button>
                      <Button variant="ghost" onClick={switchAccount}>
                        Use another account
                      </Button>
                    </div>
                    <FieldError>{accept.isError && errorMessage(accept.error)}</FieldError>
                  </div>
                ) : (
                  <SignedOutOptions
                    token={token}
                    email={preview.data.email}
                    onSignedIn={async () => {
                      await queryClient.invalidateQueries({ queryKey: meQuery.queryKey })
                      accept.mutate()
                    }}
                  />
                ))}
              <FieldError>{!me.data && accept.isError && errorMessage(accept.error)}</FieldError>
            </div>
          )}
        </CardContent>
      </Card>
    </main>
  )
}

/**
 * Not signed in: sign in with an existing account (Google, GitHub or password),
 * or create a password account for the invited email right here.
 */
function SignedOutOptions({
  token,
  email,
  onSignedIn
}: {
  readonly token: string
  readonly email: string
  readonly onSignedIn: () => Promise<void>
}) {
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState("")
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const createAccount = async (event: FormEvent) => {
    event.preventDefault()
    setPending(true)
    setError(null)
    try {
      await callApi((client) =>
        client.publicInvitations.signUp({
          params: { token },
          payload: { name: name.trim(), username: username.trim(), password }
        })
      )
    } catch (e) {
      setError(errorMessage(e))
      setPending(false)
      return
    }
    const failure = await signInWithPassword(username, password)
    if (failure) {
      setError(failure)
      setPending(false)
      return
    }
    await onSignedIn()
  }

  if (!creating) {
    return (
      <div className="flex flex-wrap gap-2">
        <Button asChild>
          <Link to="/login" search={{ redirect: `/invite/${token}` }}>
            Sign in to accept
          </Link>
        </Button>
        <Button variant="secondary" onClick={() => setCreating(true)}>
          Create an account with a password
        </Button>
      </div>
    )
  }

  return (
    <form onSubmit={createAccount} className="border-t pt-4">
      <FieldGroup>
        <p className="text-muted-foreground">
          Your account will use <strong className="text-foreground">{email}</strong>. You can sign
          in with your username or this email.
        </p>
        <Field>
          <FieldLabel htmlFor="name">Your name</FieldLabel>
          <Input
            id="name"
            value={name}
            required
            maxLength={80}
            autoComplete="name"
            autoFocus
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="username">Username</FieldLabel>
          <Input
            id="username"
            value={username}
            required
            minLength={3}
            maxLength={30}
            pattern="[a-zA-Z0-9_.]+"
            autoComplete="username"
            onChange={(e) => setUsername(e.target.value)}
          />
          <FieldDescription>3–30 letters, numbers, underscores or dots.</FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="password">Password</FieldLabel>
          <Input
            id="password"
            type="password"
            value={password}
            required
            minLength={PasswordMinLength}
            maxLength={PasswordMaxLength}
            autoComplete="new-password"
            onChange={(e) => setPassword(e.target.value)}
          />
          <FieldDescription>At least {PasswordMinLength} characters.</FieldDescription>
        </Field>
        <FieldError>{error}</FieldError>
        <div className="flex gap-2">
          <Button type="submit" disabled={pending}>
            {pending ? "Creating account…" : "Create account and join"}
          </Button>
          <Button variant="ghost" onClick={() => setCreating(false)}>
            Back
          </Button>
        </div>
      </FieldGroup>
    </form>
  )
}
