import { useMutation, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { type FormEvent, useState } from "react"
import { Button, Card, ErrorText, Field, Input } from "../../../../components/ui.tsx"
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
    <main className="max-w-xl space-y-6 p-8">
      <h1 className="text-2xl font-semibold">General</h1>

      <Card>
        <form onSubmit={save} className="space-y-4">
          <Field label="Name">
            <Input
              value={name}
              required
              maxLength={80}
              disabled={!editable}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field
            label="URL"
            hint={
              <>
                {window.location.origin}/{slug}. Changing it breaks existing links to this
                organization.
              </>
            }
          >
            <Input
              value={slug}
              required
              minLength={3}
              maxLength={40}
              pattern="[a-z0-9](?:[a-z0-9\-]*[a-z0-9])?"
              disabled={!editable}
              onChange={(e) => setSlug(e.target.value.toLowerCase())}
            />
          </Field>
          <ErrorText>{update.isError && errorMessage(update.error)}</ErrorText>
          {update.isSuccess && <p className="text-sm text-green-700">Saved.</p>}
          {editable ? (
            <Button
              type="submit"
              disabled={update.isPending || (name.trim() === org.name && slug === org.slug)}
            >
              {update.isPending ? "Saving…" : "Save"}
            </Button>
          ) : (
            <p className="text-sm text-neutral-500">Only admins can change these settings.</p>
          )}
        </form>
      </Card>

      {can(org, "org:delete") && (
        <Card className="border-red-200">
          <h2 className="font-medium text-red-700">Delete organization</h2>
          <p className="mt-1 text-sm text-neutral-600">
            Everyone loses access and pending invitations stop working. Type{" "}
            <strong>{org.slug}</strong> to confirm.
          </p>
          <div className="mt-3 flex gap-2">
            <Input
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              aria-label="Confirm organization URL"
            />
            <Button
              variant="danger"
              disabled={confirm !== org.slug || remove.isPending}
              onClick={() => remove.mutate()}
            >
              Delete
            </Button>
          </div>
          <ErrorText>{remove.isError && errorMessage(remove.error)}</ErrorText>
        </Card>
      )}
    </main>
  )
}
