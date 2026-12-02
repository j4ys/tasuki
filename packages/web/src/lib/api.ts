import { TasukiApi } from "@tasuki/domain/Api"
import { Context, Effect, Layer, ManagedRuntime } from "effect"
import { FetchHttpClient } from "effect/http"
import { HttpApiClient } from "effect/http-api"

/** Typed client derived from the shared API definition. */
export class ApiClient extends Context.Service<ApiClient, HttpApiClient.ForApi<typeof TasukiApi>>()(
  "tasuki/web/ApiClient"
) {
  static readonly layer = Layer.effect(
    ApiClient,
    HttpApiClient.make(TasukiApi, { baseUrl: window.location.origin })
  ).pipe(Layer.provide(FetchHttpClient.layer))
}

/** One runtime for the app; React code runs Effects through it. */
export const runtime = ManagedRuntime.make(ApiClient.layer)

/** Run an API call from a TanStack Query `queryFn` / `mutationFn`. */
export const callApi = <A, E>(
  f: (client: ApiClient["Service"]) => Effect.Effect<A, E>,
  options?: { readonly signal?: AbortSignal }
): Promise<A> =>
  runtime.runPromise(
    Effect.gen(function* () {
      return yield* f(yield* ApiClient)
    }),
    options
  )
