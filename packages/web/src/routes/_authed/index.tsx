import { useQuery, useSuspenseQuery } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { callApi } from "../../lib/api.ts"
import { meQuery } from "../../lib/auth.ts"

export const Route = createFileRoute("/_authed/")({
  component: Home
})

function Home() {
  const { data: me } = useSuspenseQuery(meQuery)
  const health = useQuery({
    queryKey: ["health"],
    queryFn: ({ signal }) => callApi((client) => client.health(), { signal }),
    refetchInterval: 10_000
  })

  return (
    <main className="mx-auto max-w-xl p-8">
      <h1 className="text-2xl font-semibold">Welcome{me ? `, ${me.name}` : ""}</h1>
      <p className="mt-1 text-neutral-500">Organizations and boards arrive in the next phases.</p>

      <section className="mt-8 rounded-lg border border-neutral-200 bg-white p-4">
        <h2 className="text-sm font-medium text-neutral-500">API status</h2>
        {health.isPending && <p className="mt-2">Checking…</p>}
        {health.isError && <p className="mt-2 text-red-600">API unreachable</p>}
        {health.data && (
          <dl className="mt-2 grid grid-cols-2 gap-1 text-sm">
            <dt>Status</dt>
            <dd className={health.data.status === "ok" ? "text-green-700" : "text-amber-700"}>
              {health.data.status}
            </dd>
            <dt>Database</dt>
            <dd>{health.data.database}</dd>
            <dt>Version</dt>
            <dd>{health.data.version}</dd>
          </dl>
        )}
      </section>
    </main>
  )
}
