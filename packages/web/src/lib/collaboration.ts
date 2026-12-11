import { queryOptions } from "@tanstack/react-query"
import type { AttachmentId, TaskId } from "@tasuki/domain/Ids"
import type { Notification } from "@tasuki/domain/Notifications"
import { callApi } from "./api.ts"

export const notificationsKey = ["me", "notifications"] as const

export const unreadNotificationsQuery = queryOptions({
  queryKey: [...notificationsKey, "unread-count"],
  queryFn: ({ signal }) => callApi((client) => client.notifications.unreadCount(), { signal }),
  refetchInterval: 30_000,
  staleTime: 15_000
})

export const notificationsQuery = (unreadOnly = false) =>
  queryOptions({
    queryKey: [...notificationsKey, { unreadOnly }],
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.notifications.list({
            query: unreadOnly ? { unreadOnly: "true" } : {}
          }),
        { signal }
      ),
    staleTime: 10_000
  })

export const commentsQuery = (taskId: TaskId) =>
  queryOptions({
    queryKey: ["tasks", taskId, "comments"],
    queryFn: ({ signal }) =>
      callApi((client) => client.comments.list({ params: { taskId } }), { signal }),
    staleTime: 10_000
  })

export const attachmentsQuery = (taskId: TaskId) =>
  queryOptions({
    queryKey: ["tasks", taskId, "attachments"],
    queryFn: ({ signal }) =>
      callApi((client) => client.attachments.list({ params: { taskId } }), { signal }),
    staleTime: 15_000
  })

/** Presigned inline URL for rendering an image attachment inside rich text (valid 5 min). */
export const attachmentInlineUrlQuery = (attachmentId: AttachmentId) =>
  queryOptions({
    queryKey: ["attachments", attachmentId, "inline-url"],
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.attachments.download({ params: { attachmentId }, query: { inline: "true" } }),
        { signal }
      ),
    staleTime: 240_000,
    retry: false
  })

/** Uploads a file directly to S3/R2 via presigned PUT and confirms it on the server. */
export async function uploadTaskAttachment(taskId: TaskId, file: File) {
  const contentType = file.type || "application/octet-stream"
  const { attachment, uploadUrl } = await callApi((client) =>
    client.attachments.requestUpload({
      params: { taskId },
      payload: {
        filename: file.name.trim() || "file",
        contentType,
        sizeBytes: file.size
      }
    })
  )

  const put = await fetch(uploadUrl, {
    method: "PUT",
    headers: { "Content-Type": contentType },
    body: file
  })
  if (!put.ok) {
    throw new Error(`Upload to storage failed (${put.status}).`)
  }

  return callApi((client) =>
    client.attachments.confirm({ params: { attachmentId: attachment.id } })
  )
}

export const formatBytes = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export const relativeTime = (date: Date, now = new Date()): string => {
  const seconds = Math.max(0, Math.floor((now.getTime() - date.getTime()) / 1000))
  if (seconds < 45) return "just now"
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  if (days < 7) return `${days}d ago`
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {})
  })
}

export interface NotificationSummary {
  readonly text: string
  readonly detail?: string
  readonly to?: string
}

export const describeNotification = (n: Notification): NotificationSummary => {
  const actor = n.actor?.name ?? "Someone"
  const p = n.payload
  const taskUrl = p.orgSlug && p.taskKey ? `/${p.orgSlug}/t/${p.taskKey}` : undefined
  const boardUrl = p.orgSlug && p.boardKey ? `/${p.orgSlug}/b/${p.boardKey}` : undefined
  switch (n.kind) {
    case "mention":
      return {
        text: `${actor} mentioned you on ${p.taskKey ?? "a task"}`,
        ...(p.taskTitle ? { detail: p.taskTitle } : {}),
        ...(taskUrl ? { to: taskUrl } : {})
      }
    case "comment":
      return {
        text: `${actor} commented on ${p.taskKey ?? "a task"}`,
        ...(p.taskTitle ? { detail: p.taskTitle } : {}),
        ...(taskUrl ? { to: taskUrl } : {})
      }
    case "assigned":
      return {
        text: `${actor} assigned ${p.taskKey ?? "a task"} to you`,
        ...(p.taskTitle ? { detail: p.taskTitle } : {}),
        ...(taskUrl ? { to: taskUrl } : {})
      }
    case "board_added":
      return {
        text: `${actor} added you to ${p.boardName ?? "a board"}`,
        ...(p.roleName ? { detail: `Role: ${p.roleName}` } : {}),
        ...(boardUrl ? { to: boardUrl } : {})
      }
    case "invited":
      return {
        text: `${actor} invited you to ${p.orgName ?? "an organization"}`,
        ...(p.roleName ? { detail: `Role: ${p.roleName}` } : {})
      }
  }
}
