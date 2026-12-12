import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import type { NotificationId } from "@tasuki/domain/Ids"
import type { Notification } from "@tasuki/domain/Notifications"
import { Button } from "@tasuki/ui/components/button"
import { FieldError } from "@tasuki/ui/components/field"
import { BellIcon, CheckCheckIcon } from "lucide-react"
import { useState } from "react"
import { activeTabClass, PageHeader, tabClass } from "../../../components/PageHeader.tsx"
import { UserAvatar } from "../../../components/UserAvatar.tsx"
import { callApi } from "../../../lib/api.ts"
import {
  describeNotification,
  notificationsKey,
  notificationsQuery,
  relativeTime,
  unreadNotificationsQuery
} from "../../../lib/collaboration.ts"
import { errorMessage } from "../../../lib/errors.ts"

export const Route = createFileRoute("/_authed/$orgSlug/notifications")({
  component: NotificationsPage
})

function NotificationsPage() {
  const [unreadOnly, setUnreadOnly] = useState(false)
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const list = useQuery(notificationsQuery(unreadOnly))
  const unread = useQuery(unreadNotificationsQuery)

  const refresh = () => queryClient.invalidateQueries({ queryKey: notificationsKey })

  const markRead = useMutation({
    mutationFn: (notificationId: NotificationId) =>
      callApi((client) => client.notifications.markRead({ params: { notificationId } })),
    onSuccess: refresh
  })

  const markAllRead = useMutation({
    mutationFn: () => callApi((client) => client.notifications.markAllRead()),
    onSuccess: refresh
  })

  const open = async (notification: Notification) => {
    const info = describeNotification(notification)
    if (notification.readAt === null) {
      await markRead.mutateAsync(notification.id).catch(() => {})
    }
    if (info.to) {
      await navigate({ to: info.to })
    }
  }

  const unreadCount = unread.data?.count ?? 0

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        title="Notifications"
        tabs={
          <>
            <button
              type="button"
              className={`${tabClass} ${!unreadOnly ? activeTabClass : ""}`}
              onClick={() => setUnreadOnly(false)}
            >
              All
            </button>
            <button
              type="button"
              className={`${tabClass} ${unreadOnly ? activeTabClass : ""}`}
              onClick={() => setUnreadOnly(true)}
            >
              Unread{unreadCount > 0 ? ` (${unreadCount})` : ""}
            </button>
          </>
        }
        actions={
          unreadCount > 0 ? (
            <Button
              variant="outline"
              size="sm"
              loading={markAllRead.isPending}
              onClick={() => markAllRead.mutate()}
            >
              <CheckCheckIcon />
              Mark all read
            </Button>
          ) : null
        }
      />

      <div className="min-h-0 flex-1 overflow-y-auto">
        {list.isPending && <p className="p-6 text-muted-foreground">Loading…</p>}
        {list.isError && <FieldError className="p-6">{errorMessage(list.error)}</FieldError>}
        {list.data && list.data.length === 0 && (
          <div className="flex flex-col items-center justify-center gap-2 px-6 py-16 text-center">
            <BellIcon className="size-6 text-muted-foreground/60" />
            <p className="font-medium">
              {unreadOnly ? "You're all caught up" : "No notifications yet"}
            </p>
            <p className="text-muted-foreground">
              Mentions, task assignments, replies and board invites will show up here.
            </p>
          </div>
        )}
        {list.data && list.data.length > 0 && (
          <ul className="divide-y divide-border">
            {list.data.map((notification) => {
              const info = describeNotification(notification)
              const isUnread = notification.readAt === null
              return (
                <li key={notification.id}>
                  <button
                    type="button"
                    onClick={() => void open(notification)}
                    className={`flex w-full items-start gap-3 px-6 py-3.5 text-left transition-colors hover:bg-accent ${
                      isUnread ? "bg-selected/50" : ""
                    }`}
                  >
                    <span className="mt-1.5 flex size-2 shrink-0 items-center justify-center">
                      {isUnread && <span className="size-2 rounded-full bg-primary" />}
                    </span>
                    {notification.actor ? (
                      <UserAvatar
                        name={notification.actor.name}
                        image={notification.actor.image}
                        className="mt-0.5 size-6 text-[10px]"
                      />
                    ) : (
                      <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-secondary text-muted-foreground">
                        <BellIcon className="size-3.5" />
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium text-foreground">{info.text}</span>
                      {info.detail && (
                        <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                          {info.detail}
                        </span>
                      )}
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                      {relativeTime(notification.createdAt)}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}
