import { useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router"
import type { AttachmentId, StatusId, TaskId, TaskTypeId } from "@tasuki/domain/Ids"
import type { Color } from "@tasuki/domain/Statuses"
import type { CreateTask } from "@tasuki/domain/Tasks"
import { Button } from "@tasuki/ui/components/button"
import { FieldError } from "@tasuki/ui/components/field"
import { ChevronRightIcon, SquareKanbanIcon } from "lucide-react"
import { useState } from "react"
import { resolvePendingImagesInDoc } from "../../../../../components/tasks/attachmentImageExtension.tsx"
import {
  CreateTaskForm,
  type PendingAttachment
} from "../../../../../components/tasks/CreateTaskForm.tsx"
import { callApi } from "../../../../../lib/api.ts"
import { meQuery } from "../../../../../lib/auth.ts"
import { attachmentsQuery, uploadTaskAttachment } from "../../../../../lib/collaboration.ts"
import { errorMessage } from "../../../../../lib/errors.ts"
import { labelsQuery, statusesQuery, tasksQuery, taskTypesQuery } from "../../../../../lib/tasks.ts"
import { useAssignableUsers, useTaskActions } from "../../../../../lib/useTaskActions.ts"
import { useOrg } from "../../../$orgSlug.tsx"
import { useBoard } from "../$boardKey.tsx"

interface NewTaskSearch {
  readonly status?: string
  readonly type?: string
  readonly parent?: string
}

const text = (value: unknown) => (typeof value === "string" && value !== "" ? value : undefined)

/** Full-page task composer at `/:orgSlug/b/:boardKey/new`. */
export const Route = createFileRoute("/_authed/$orgSlug/b/$boardKey/new")({
  validateSearch: (search: Record<string, unknown>): NewTaskSearch => {
    const out: { -readonly [K in keyof NewTaskSearch]?: NewTaskSearch[K] } = {}
    for (const key of ["status", "type", "parent"] as const) {
      const value = text(search[key])
      if (value) out[key] = value
    }
    return out
  },
  component: NewTaskPage
})

function NewTaskPage() {
  const org = useOrg()
  const board = useBoard()
  const search = Route.useSearch()
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  const me = useQuery(meQuery)
  const statuses = useQuery(statusesQuery(board.id))
  const labels = useQuery(labelsQuery(board.id))
  const tasks = useQuery(tasksQuery(board.id))
  const taskTypes = useQuery(taskTypesQuery(board.id))
  const people = useAssignableUsers(org, board)
  const actions = useTaskActions(board)
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState<string | null>(null)

  const canCreate = board.permissions.includes("task:create")

  const goBack = () =>
    void navigate({
      to: "/$orgSlug/b/$boardKey",
      params: { orgSlug: org.slug, boardKey: board.key }
    })

  if (!canCreate) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <header className="flex min-h-[46px] items-center gap-1.5 border-b px-4 text-sm text-muted-foreground">
          <Link
            to="/$orgSlug/b/$boardKey"
            params={{ orgSlug: org.slug, boardKey: board.key }}
            className="flex items-center gap-1.5 font-medium hover:text-foreground"
          >
            <SquareKanbanIcon className="size-3.75" />
            {board.name}
          </Link>
          <ChevronRightIcon className="size-3.5" />
          <span className="font-medium text-foreground">New task</span>
        </header>
        <div className="mx-auto max-w-md p-8">
          <h1 className="text-xl font-semibold">Can't create tasks here</h1>
          <p className="mt-1 text-muted-foreground">
            {board.archivedAt !== null
              ? "This board is archived. Restore it before adding tasks."
              : "You don't have permission to create tasks on this board."}
          </p>
          <Button asChild variant="outline" className="mt-4">
            <Link to="/$orgSlug/b/$boardKey" params={{ orgSlug: org.slug, boardKey: board.key }}>
              Back to board
            </Link>
          </Button>
        </div>
      </div>
    )
  }

  if (statuses.isPending || taskTypes.isPending) {
    return <p className="p-6 text-muted-foreground">Loading…</p>
  }

  if (statuses.isError || taskTypes.isError) {
    return (
      <div className="p-6">
        <FieldError>{errorMessage(statuses.error ?? taskTypes.error)}</FieldError>
      </div>
    )
  }

  const createLabel = async (name: string, color: Color) => {
    const created = await callApi((client) =>
      client.labels.create({ params: { boardId: board.id }, payload: { name, color } })
    )
    await queryClient.invalidateQueries({ queryKey: labelsQuery(board.id).queryKey })
    return created
  }

  const handleSubmit = async (
    input: CreateTask,
    pendingFiles: ReadonlyArray<PendingAttachment>
  ) => {
    setUploadError(null)
    if (pendingFiles.length === 0) {
      return actions.create.mutateAsync(input)
    }

    // Create the task first (without temporary blob preview URLs), then upload
    // attachments and replace any inline pending image nodes with real IDs.
    const { description, ...withoutDescription } = input
    const created = await actions.create.mutateAsync(withoutDescription)
    setUploading(true)
    try {
      const uploadedMap = new Map<string, { id: AttachmentId; filename: string }>()
      for (const item of pendingFiles) {
        const uploaded = await uploadTaskAttachment(created.id, item.file)
        uploadedMap.set(item.id, { id: uploaded.id, filename: uploaded.filename })
      }
      await queryClient.invalidateQueries({ queryKey: attachmentsQuery(created.id).queryKey })
      if (description) {
        const resolved = resolvePendingImagesInDoc(description, uploadedMap)
        return await actions.update.mutateAsync({
          taskId: created.id,
          changes: { description: resolved }
        })
      }
      return created
    } catch (err) {
      setUploadError(errorMessage(err))
      throw err
    } finally {
      setUploading(false)
    }
  }

  return (
    <CreateTaskForm
      board={board}
      reporter={me.data ?? null}
      statuses={statuses.data}
      types={taskTypes.data}
      labels={labels.data ?? []}
      tasks={tasks.data ?? []}
      people={people}
      initialStatusId={search.status as StatusId | undefined}
      initialTypeId={search.type as TaskTypeId | undefined}
      initialParentId={search.parent as TaskId | undefined}
      pending={actions.create.isPending || uploading}
      error={uploadError ?? (actions.create.isError ? errorMessage(actions.create.error) : null)}
      onSubmit={handleSubmit}
      onCreateLabel={createLabel}
      onCancel={goBack}
      onCreated={(task) =>
        void navigate({
          to: "/$orgSlug/b/$boardKey",
          params: { orgSlug: org.slug, boardKey: board.key },
          search: { task: task.key }
        })
      }
      onOpenTask={(key) =>
        void navigate({
          to: "/$orgSlug/t/$taskKey",
          params: { orgSlug: org.slug, taskKey: key }
        })
      }
    />
  )
}
