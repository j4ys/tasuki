import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "@tasuki/ui/components/dropdown-menu"
import { LogOutIcon } from "lucide-react"
import { authClient, meQuery } from "../lib/auth.ts"
import { UserAvatar } from "./UserAvatar.tsx"

/** The signed-in user's name and avatar, opening a menu with "Sign out". */
export function AccountMenu() {
  const { data: me } = useSuspenseQuery(meQuery)
  const queryClient = useQueryClient()
  const navigate = useNavigate()

  const signOut = async () => {
    await authClient.signOut()
    queryClient.clear()
    await navigate({ to: "/login", search: { redirect: "/" } })
  }

  if (!me) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Your account, ${me.name}`}
        className="flex h-9 w-full items-center gap-[9px] rounded-md px-1.5 text-left font-medium text-sidebar-foreground outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-ring"
      >
        <UserAvatar name={me.name} image={me.image} className="size-5 text-[9px]" />
        <span className="flex-1 truncate">{me.name}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="w-56">
        <DropdownMenuLabel className="font-normal">
          <span className="block font-medium">{me.name}</span>
          <span className="block truncate text-xs text-muted-foreground">{me.email}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={signOut}>
          <LogOutIcon />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
