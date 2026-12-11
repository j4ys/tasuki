import { useMutation, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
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
import { AccountMenu } from "../../components/AccountMenu.tsx"
import { callApi } from "../../lib/api.ts"
import { errorMessage } from "../../lib/errors.ts"
import { orgsQuery, slugify } from "../../lib/orgs.ts"

export const Route = createFileRoute("/_authed/onboarding")({
  component: Onboarding
})

function Onboarding() {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [name, setName] = useState("")
  const [slug, setSlug] = useState("")
  const [slugEdited, setSlugEdited] = useState(false)

  const create = useMutation({
    mutationFn: () =>
      callApi((client) => client.orgs.create({ payload: { name: name.trim(), slug } })),
    onSuccess: async (org) => {
      await queryClient.invalidateQueries({ queryKey: orgsQuery.queryKey })
      await navigate({ to: "/$orgSlug", params: { orgSlug: org.slug } })
    }
  })

  const submit = (event: FormEvent) => {
    event.preventDefault()
    create.mutate()
  }

  return (
    <main className="mx-auto max-w-md p-8">
      <div className="mb-8 w-56">
        <AccountMenu />
      </div>
      <h1 className="text-2xl font-semibold">Create an organization</h1>
      <p className="mt-1 text-muted-foreground">
        Organizations hold your boards and team. If you were invited to one, open the link in your
        invitation email instead.
      </p>
      <Card className="mt-6">
        <CardContent>
          <form onSubmit={submit}>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="org-name">Name</FieldLabel>
                <Input
                  id="org-name"
                  value={name}
                  required
                  maxLength={80}
                  autoFocus
                  onChange={(e) => {
                    setName(e.target.value)
                    if (!slugEdited) setSlug(slugify(e.target.value))
                  }}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="org-slug">URL</FieldLabel>
                <Input
                  id="org-slug"
                  value={slug}
                  required
                  minLength={3}
                  maxLength={40}
                  pattern="[a-z0-9](?:[a-z0-9\-]*[a-z0-9])?"
                  title="Lowercase letters, numbers and hyphens"
                  onChange={(e) => {
                    setSlug(e.target.value.toLowerCase())
                    setSlugEdited(true)
                  }}
                />
                <FieldDescription>
                  {window.location.origin}/{slug || "your-org"}
                </FieldDescription>
              </Field>
              <FieldError>{create.isError && errorMessage(create.error)}</FieldError>
              <Button type="submit" className="self-start" disabled={create.isPending}>
                {create.isPending ? "Creating…" : "Create organization"}
              </Button>
            </FieldGroup>
          </form>
        </CardContent>
      </Card>
    </main>
  )
}
