import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import type { BoardVisibility } from "@tasuki/domain/Boards"
import type { RoleId } from "@tasuki/domain/Ids"
import type { MyOrg } from "@tasuki/domain/Orgs"
import { SystemRoleIds } from "@tasuki/domain/Roles"
import { Button } from "@tasuki/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@tasuki/ui/components/dialog"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel
} from "@tasuki/ui/components/field"
import { Input } from "@tasuki/ui/components/input"
import { Textarea } from "@tasuki/ui/components/textarea"
import { type FormEvent, useState } from "react"
import { callApi } from "../lib/api.ts"
import { boardsKey, suggestKey } from "../lib/boards.ts"
import { errorMessage } from "../lib/errors.ts"
import { VisibilityField } from "./VisibilityField.tsx"

/** Creates a board in `org` and opens it. */
export function CreateBoardDialog({
  org,
  open,
  onOpenChange
}: {
  readonly org: MyOrg
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
}) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [name, setName] = useState("")
  const [key, setKey] = useState("")
  const [keyEdited, setKeyEdited] = useState(false)
  const [description, setDescription] = useState("")
  const [visibility, setVisibility] = useState<BoardVisibility>("private")
  const [defaultRoleId, setDefaultRoleId] = useState<RoleId>(SystemRoleIds.viewer)

  const reset = () => {
    setName("")
    setKey("")
    setKeyEdited(false)
    setDescription("")
    setVisibility("private")
    setDefaultRoleId(SystemRoleIds.viewer)
    create.reset()
  }

  const create = useMutation({
    mutationFn: () =>
      callApi((client) =>
        client.boards.create({
          params: { orgId: org.id },
          payload: {
            name: name.trim(),
            key,
            description: description.trim(),
            visibility,
            defaultRoleId
          }
        })
      ),
    onSuccess: async (board) => {
      await queryClient.invalidateQueries({ queryKey: boardsKey(org.id) })
      onOpenChange(false)
      reset()
      await navigate({
        to: "/$orgSlug/b/$boardKey",
        params: { orgSlug: org.slug, boardKey: board.key }
      })
    }
  })

  const submit = (event: FormEvent) => {
    event.preventDefault()
    create.mutate()
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next)
        if (!next) reset()
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>New board</DialogTitle>
            <DialogDescription>You'll be its Board Admin.</DialogDescription>
          </DialogHeader>
          <FieldGroup className="py-5">
            <div className="flex gap-3">
              <Field className="flex-1">
                <FieldLabel htmlFor="board-name">Name</FieldLabel>
                <Input
                  id="board-name"
                  required
                  autoFocus
                  maxLength={80}
                  value={name}
                  placeholder="Website"
                  onChange={(e) => {
                    setName(e.target.value)
                    if (!keyEdited) setKey(suggestKey(e.target.value))
                  }}
                />
              </Field>
              <Field className="w-28">
                <FieldLabel htmlFor="board-key">Key</FieldLabel>
                <Input
                  id="board-key"
                  required
                  pattern="[A-Z][A-Z0-9]{1,9}"
                  title="2 to 10 uppercase letters or digits, starting with a letter"
                  value={key}
                  className="tabular-nums"
                  onChange={(e) => {
                    setKey(
                      e.target.value
                        .toUpperCase()
                        .replace(/[^A-Z0-9]/g, "")
                        .slice(0, 10)
                    )
                    setKeyEdited(true)
                  }}
                />
              </Field>
            </div>
            <FieldDescription className="-mt-3">
              Task keys start with it, like {key || "WEB"}-42. It can't be changed later.
            </FieldDescription>
            <Field>
              <FieldLabel htmlFor="board-description">Description</FieldLabel>
              <Textarea
                id="board-description"
                maxLength={2000}
                value={description}
                placeholder="What is this board for? (optional)"
                onChange={(e) => setDescription(e.target.value)}
              />
            </Field>
            <VisibilityField
              orgId={org.id}
              orgName={org.name}
              visibility={visibility}
              defaultRoleId={defaultRoleId}
              onVisibilityChange={setVisibility}
              onDefaultRoleChange={setDefaultRoleId}
            />
            <FieldError>{create.isError && errorMessage(create.error)}</FieldError>
          </FieldGroup>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={create.isPending}>
              {create.isPending ? "Creating…" : "Create board"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
