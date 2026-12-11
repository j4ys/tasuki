import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query"
import { createFileRoute, Outlet, redirect, useNavigate } from "@tanstack/react-router"
import { Button } from "@tasuki/ui/components/button"
import { UserAvatar } from "../components/UserAvatar.tsx"
import { authClient, meQuery } from "../lib/auth.ts"

/** Layout for every page that requires a signed-in user. */
export const Route = createFileRoute("/_authed")({
  beforeLoad: async ({ context, location }) => {
    const me = await context.queryClient.ensureQueryData(meQuery)
    if (!me) throw redirect({ to: "/login", search: { redirect: location.href } })
  },
  component: AuthedLayout
})

function AuthedLayout() {
  const { data: me } = useSuspenseQuery(meQuery)
  const queryClient = useQueryClient()
  const navigate = useNavigate()

  const signOut = async () => {
    await authClient.signOut()
    queryClient.clear()
    await navigate({ to: "/login", search: { redirect: "/" } })
  }

  return (
    <div className="min-h-screen">
      <header className="flex h-[53px] items-center justify-between border-b px-6">
        <span className="font-semibold">Tasuki</span>
        {me && (
          <div className="flex items-center gap-3">
            <UserAvatar name={me.name} image={me.image} className="size-7" />
            <span>{me.name}</span>
            <Button variant="ghost" onClick={signOut}>
              Sign out
            </Button>
          </div>
        )}
      </header>
      <Outlet />
    </div>
  )
}
