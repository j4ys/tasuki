import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { Board } from "@tasuki/domain/Boards"
import type { LabelId } from "@tasuki/domain/Ids"
import { type Color, Colors, type Label, type UpdateLabel } from "@tasuki/domain/Statuses"
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from "@tasuki/ui/components/alert-dialog"
import { Button } from "@tasuki/ui/components/button"
import { FieldError } from "@tasuki/ui/components/field"
import { Input } from "@tasuki/ui/components/input"
import { Trash2Icon } from "lucide-react"
import { type FormEvent, useState } from "react"
import { callApi } from "../../lib/api.ts"
import { errorMessage } from "../../lib/errors.ts"
import { boardTasksKey, labelsQuery, tasksQuery } from "../../lib/tasks.ts"
import { LabelChip } from "../tasks/TaskProperties.tsx"
import { ColorSelect, plural } from "./ColumnsTab.tsx"

/** The board's labels: rename, recolor, add and delete (needs `board:update`). */
export function LabelsTab({ board }: { readonly board: Board }) {
  const queryClient = useQueryClient()
  const labels = useQuery(labelsQuery(board.id))
  const tasks = useQuery(tasksQuery(board.id))
  const editable = board.permissions.includes("board:update")
  const [name, setName] = useState("")
  const [deleting, setDeleting] = useState<Label | null>(null)

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: labelsQuery(board.id).queryKey }),
      queryClient.invalidateQueries({ queryKey: boardTasksKey(board.id) })
    ])

  const update = useMutation({
    mutationFn: (input: { labelId: LabelId; changes: UpdateLabel }) =>
      callApi((client) =>
        client.labels.update({
          params: { boardId: board.id, labelId: input.labelId },
          payload: input.changes
        })
      ),
    onSettled: refresh
  })
  const create = useMutation({
    mutationFn: (color: Color) =>
      callApi((client) =>
        client.labels.create({
          params: { boardId: board.id },
          payload: { name: name.trim(), color }
        })
      ),
    onSuccess: async () => {
      setName("")
      await refresh()
    }
  })
  const remove = useMutation({
    mutationFn: (labelId: LabelId) =>
      callApi((client) => client.labels.delete({ params: { boardId: board.id, labelId } })),
    onSuccess: async () => {
      setDeleting(null)
      await refresh()
    }
  })

  const list = labels.data ?? []
  const used = (id: LabelId) => (tasks.data ?? []).filter((t) => t.labelIds.includes(id)).length
  const add = (event: FormEvent) => {
    event.preventDefault()
    if (name.trim()) create.mutate(Colors[list.length % Colors.length] ?? "gray")
  }
  const error = update.error ?? create.error

  return (
    <div className="max-w-3xl space-y-5 px-7 py-6">
      <p className="text-muted-foreground">
        {editable
          ? "Anyone who can edit tasks can add labels while tagging. Renaming, recoloring and deleting them happens here."
          : "Labels on this board. Board Admins can rename and delete them."}
      </p>
      {list.length === 0 ? (
        <p className="text-muted-foreground">No labels yet.</p>
      ) : (
        <div className="overflow-hidden rounded-xl border">
          {list.map((label) => (
            <div
              key={label.id}
              className="flex flex-wrap items-center gap-2 border-t px-3 py-2 first:border-t-0"
            >
              <span className="w-32">
                <LabelChip label={label} />
              </span>
              <Input
                aria-label={`Name of ${label.name}`}
                defaultValue={label.name}
                key={label.name}
                maxLength={40}
                disabled={!editable}
                onBlur={(e) => {
                  const value = e.target.value.trim()
                  if (value && value !== label.name) {
                    update.mutate({ labelId: label.id, changes: { name: value } })
                  } else e.target.value = label.name
                }}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                className="h-7.5 min-w-32 flex-1"
              />
              <ColorSelect
                label={`Color of ${label.name}`}
                value={label.color}
                disabled={!editable}
                onChange={(color) => update.mutate({ labelId: label.id, changes: { color } })}
              />
              <span className="w-14 text-right text-xs text-muted-foreground">
                {plural(used(label.id), "task")}
              </span>
              {editable && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Delete ${label.name}`}
                  className="text-muted-foreground"
                  onClick={() => setDeleting(label)}
                >
                  <Trash2Icon />
                </Button>
              )}
            </div>
          ))}
        </div>
      )}
      {editable && (
        <form onSubmit={add} className="flex items-center gap-2">
          <Input
            aria-label="New label name"
            placeholder="New label"
            maxLength={40}
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="max-w-60"
          />
          <Button
            type="submit"
            variant="outline"
            disabled={!name.trim()}
            loading={create.isPending}
          >
            {create.isPending ? "Adding…" : "Add label"}
          </Button>
        </form>
      )}
      <FieldError>{error && errorMessage(error)}</FieldError>
      <AlertDialog open={deleting !== null} onOpenChange={(open) => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{deleting?.name}”?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleting && used(deleting.id) > 0
                ? `It's removed from ${plural(used(deleting.id), "task")}.`
                : "No tasks use it."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <FieldError>{remove.isError && errorMessage(remove.error)}</FieldError>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button
              variant="destructive"
              loading={remove.isPending}
              onClick={() => deleting && remove.mutate(deleting.id)}
            >
              {remove.isPending ? "Deleting…" : "Delete label"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
