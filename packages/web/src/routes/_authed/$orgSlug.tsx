import { useQuery, useSuspenseQuery } from "@tanstack/react-query"
import { createFileRoute, Link, notFound, Outlet, useNavigate } from "@tanstack/react-router"
import type { MyOrg } from "@tasuki/domain/Orgs"
import { Button } from "@tasuki/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "@tasuki/ui/components/dropdown-menu"
import {
  BellIcon,
  CheckIcon,
  ChevronsUpDownIcon,
  LockIcon,
  PlusIcon,
  SettingsIcon,
  SquareKanbanIcon
} from "lucide-react"
import { useState } from "react"
import { AccountMenu } from "../../components/AccountMenu.tsx"
import { CreateBoardDialog } from "../../components/CreateBoardDialog.tsx"
import { boardsQuery } from "../../lib/boards.ts"
import { unreadNotificationsQuery } from "../../lib/collaboration.ts"
import { can, orgsQuery } from "../../lib/orgs.ts"

/** Layout for everything inside an org: the sidebar, and the page in an inset panel. */
export const Route = createFileRoute("/_authed/$orgSlug")({
  beforeLoad: async ({ context, params }) => {
    const orgs = await context.queryClient.ensureQueryData(orgsQuery)
    if (!orgs.some((org) => org.slug === params.orgSlug)) throw notFound()
  },
  component: OrgLayout,
  notFoundComponent: () => (
    <main className="mx-auto max-w-md p-8">
      <h1 className="text-xl font-semibold">Organization not found</h1>
      <p className="mt-1 text-muted-foreground">It doesn't exist, or you aren't a member.</p>
      <Button asChild variant="outline" className="mt-4">
        <Link to="/">Go to your organizations</Link>
      </Button>
    </main>
  )
})

/** The current org; only valid below the `$orgSlug` route. */
export function useOrg() {
  const { orgSlug } = Route.useParams()
  const { data: orgs } = useSuspenseQuery(orgsQuery)
  const org = orgs.find((o) => o.slug === orgSlug)
  if (!org) throw notFound()
  return org
}

/** Shared look of a sidebar row (board link, Settings). */
const navItemClass =
  "flex h-7.5 w-full items-center gap-[9px] rounded-md px-2 font-medium text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground [&_svg]:size-3.75 [&_svg]:shrink-0"
const activeNavItem = { className: "bg-sidebar-accent text-sidebar-accent-foreground" }

function OrgLayout() {
  const org = useOrg()
  const unread = useQuery(unreadNotificationsQuery)
  const unreadCount = unread.data?.count ?? 0
  return (
    // Wide screens: sidebar and panel fill the window and the page scrolls inside the panel.
    // Narrow screens: the sidebar stacks above the panel and the whole page scrolls.
    <div className="flex min-h-screen flex-wrap content-start bg-sidebar md:h-screen md:flex-nowrap">
      <nav
        aria-label="Main"
        className="flex flex-[1_0_216px] flex-col gap-4 px-2.5 pt-3 pb-2.5 md:max-w-60 md:overflow-y-auto md:pr-0"
      >
        <OrgSwitcher org={org} />
        <Link
          to="/$orgSlug/notifications"
          params={{ orgSlug: org.slug }}
          aria-label={unreadCount > 0 ? `Notifications (${unreadCount} unread)` : undefined}
          className={navItemClass}
          activeProps={activeNavItem}
        >
          <BellIcon />
          <span className="flex-1 truncate">Notifications</span>
          {unreadCount > 0 && (
            <span aria-hidden="true" className="text-xs font-semibold text-primary tabular-nums">
              {unreadCount > 99 ? "99+" : unreadCount}
            </span>
          )}
        </Link>
        <BoardsNav org={org} />
        <div className="mt-auto flex flex-col gap-px">
          <Link
            to="/$orgSlug/settings"
            params={{ orgSlug: org.slug }}
            className={navItemClass}
            activeProps={activeNavItem}
          >
            <SettingsIcon />
            Settings
          </Link>
          <AccountMenu />
        </div>
      </nav>
      <main className="m-2 flex min-w-0 flex-[999_1_560px] flex-col overflow-hidden rounded-[10px] border bg-background md:min-h-0">
        <Outlet />
      </main>
    </div>
  )
}

function OrgSwitcher({ org }: { readonly org: MyOrg }) {
  const { data: orgs } = useSuspenseQuery(orgsQuery)
  const navigate = useNavigate()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Switch organization, ${org.name}`}
        className="flex h-8.5 w-full items-center gap-[9px] rounded-md px-1.5 text-left outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span
          aria-hidden="true"
          className="flex size-5.5 shrink-0 items-center justify-center rounded-md bg-primary text-xs font-semibold text-primary-foreground"
        >
          {org.name.slice(0, 1).toUpperCase()}
        </span>
        <span className="flex-1 truncate font-semibold">{org.name}</span>
        <ChevronsUpDownIcon className="size-3.75 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        {orgs.map((o) => (
          <DropdownMenuItem
            key={o.id}
            onSelect={() => void navigate({ to: "/$orgSlug", params: { orgSlug: o.slug } })}
          >
            <span className="flex-1 truncate">{o.name}</span>
            {o.id === org.id && <CheckIcon />}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void navigate({ to: "/onboarding" })}>
          <PlusIcon />
          New organization
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function BoardsNav({ org }: { readonly org: MyOrg }) {
  const boards = useQuery(boardsQuery(org.id))
  const [creating, setCreating] = useState(false)
  return (
    <div className="flex flex-col gap-px">
      <div className="flex h-7 items-center pl-2 text-xs font-medium text-sidebar-foreground">
        <Link
          to="/$orgSlug"
          params={{ orgSlug: org.slug }}
          className="flex-1 hover:text-foreground"
        >
          Boards
        </Link>
        {can(org, "board:create") && (
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="New board"
            className="text-muted-foreground"
            onClick={() => setCreating(true)}
          >
            <PlusIcon />
          </Button>
        )}
      </div>
      {boards.data?.map((board) => (
        <Link
          key={board.id}
          to="/$orgSlug/b/$boardKey"
          params={{ orgSlug: org.slug, boardKey: board.key }}
          className={navItemClass}
          activeProps={activeNavItem}
        >
          <SquareKanbanIcon />
          <span className="flex-1 truncate">{board.name}</span>
          {board.visibility === "private" && (
            <LockIcon role="img" aria-label="Private board" className="text-muted-foreground" />
          )}
        </Link>
      ))}
      {boards.data?.length === 0 && (
        <p className="px-2 py-1 text-xs text-muted-foreground">No boards yet.</p>
      )}
      <CreateBoardDialog org={org} open={creating} onOpenChange={setCreating} />
    </div>
  )
}
