import { useMutation, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { type FormEvent, useState } from "react"
import { Button, Card, ErrorText, Field, Input } from "../../components/ui.tsx"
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
      <h1 className="text-2xl font-semibold">Create an organization</h1>
      <p className="mt-1 text-neutral-500">
        Organizations hold your boards and team. If you were invited to one, open the link in your
        invitation email instead.
      </p>
      <Card className="mt-6">
        <form onSubmit={submit} className="space-y-4">
          <Field label="Name">
            <Input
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
          <Field label="URL" hint={`${window.location.origin}/${slug || "your-org"}`}>
            <Input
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
          </Field>
          <ErrorText>{create.isError && errorMessage(create.error)}</ErrorText>
          <Button type="submit" disabled={create.isPending}>
            {create.isPending ? "Creating…" : "Create organization"}
          </Button>
        </form>
      </Card>
    </main>
  )
}
