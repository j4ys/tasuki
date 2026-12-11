import { useMutation, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { Button } from "@tasuki/ui/components/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from "@tasuki/ui/components/card"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel
} from "@tasuki/ui/components/field"
import { Input } from "@tasuki/ui/components/input"
import { type FormEvent, useState } from "react"
import { callApi } from "../../../../lib/api.ts"
import { errorMessage } from "../../../../lib/errors.ts"
import { can, orgsQuery } from "../../../../lib/orgs.ts"
import { useOrg } from "../../$orgSlug.tsx"

export const Route = createFileRoute("/_authed/$orgSlug/settings/general")({
  component: GeneralSettings
})

function GeneralSettings() {
  const org = useOrg()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const editable = can(org, "org:update")
  const [name, setName] = useState(org.name)
  const [slug, setSlug] = useState(org.slug)
  const [confirm, setConfirm] = useState("")

  const update = useMutation({
    mutationFn: () =>
      callApi((client) =>
        client.orgs.update({
          params: { orgId: org.id },
          payload: {
            ...(name.trim() !== org.name ? { name: name.trim() } : {}),
            ...(slug !== org.slug ? { slug } : {})
          }
        })
      ),
    onSuccess: async (updated) => {
      await queryClient.invalidateQueries({ queryKey: orgsQuery.queryKey })
      if (updated.slug !== org.slug) {
        await navigate({
          to: "/$orgSlug/settings/general",
          params: { orgSlug: updated.slug },
          replace: true
        })
      }
    }
  })

  const remove = useMutation({
    mutationFn: () => callApi((client) => client.orgs.delete({ params: { orgId: org.id } })),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: orgsQuery.queryKey })
      await navigate({ to: "/" })
    }
  })

  const save = (event: FormEvent) => {
    event.preventDefault()
    update.mutate()
  }

  return (
    <div className="max-w-xl space-y-6 px-7 py-6">
      <Card>
        <CardContent>
          <form onSubmit={save}>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="org-name">Name</FieldLabel>
                <Input
                  id="org-name"
                  value={name}
                  required
                  maxLength={80}
                  disabled={!editable}
                  onChange={(e) => setName(e.target.value)}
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
                  disabled={!editable}
                  onChange={(e) => setSlug(e.target.value.toLowerCase())}
                />
                <FieldDescription>
                  {window.location.origin}/{slug}. Changing it breaks existing links to this
                  organization.
                </FieldDescription>
              </Field>
              <FieldError>{update.isError && errorMessage(update.error)}</FieldError>
              {update.isSuccess && <p className="text-muted-foreground">Saved.</p>}
              {editable ? (
                <Button
                  type="submit"
                  className="self-start"
                  disabled={name.trim() === org.name && slug === org.slug}
                  loading={update.isPending}
                >
                  {update.isPending ? "Saving…" : "Save"}
                </Button>
              ) : (
                <p className="text-muted-foreground">Only admins can change these settings.</p>
              )}
            </FieldGroup>
          </form>
        </CardContent>
      </Card>

      {can(org, "org:delete") && (
        <Card className="border-destructive/40">
          <CardHeader>
            <CardTitle className="text-destructive">Delete organization</CardTitle>
            <CardDescription>
              Everyone loses access and pending invitations stop working. Type{" "}
              <strong className="text-foreground">{org.slug}</strong> to confirm.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex gap-2">
              <Input
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                aria-label="Confirm organization URL"
              />
              <Button
                variant="destructive"
                disabled={confirm !== org.slug}
                loading={remove.isPending}
                onClick={() => remove.mutate()}
              >
                {remove.isPending ? "Deleting…" : "Delete"}
              </Button>
            </div>
            <FieldError>{remove.isError && errorMessage(remove.error)}</FieldError>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
