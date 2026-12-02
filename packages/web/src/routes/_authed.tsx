import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query"
import { createFileRoute, Outlet, redirect, useNavigate } from "@tanstack/react-router"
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
      <header className="flex items-center justify-between border-b border-neutral-200 bg-white px-6 py-3">
        <span className="font-semibold">Tasuki</span>
        {me && (
          <div className="flex items-center gap-3 text-sm">
            {me.image && <img src={me.image} alt="" className="size-7 rounded-full" />}
            <span>{me.name}</span>
            <button
              type="button"
              onClick={signOut}
              className="rounded-md px-2 py-1 text-neutral-600 hover:bg-neutral-100"
            >
              Sign out
            </button>
          </div>
        )}
      </header>
      <Outlet />
    </div>
  )
}
