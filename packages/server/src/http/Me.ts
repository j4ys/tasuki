import { TasukiApi } from "@tasuki/domain/Api"
import { CurrentUser } from "@tasuki/domain/Auth"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

export const MeHandlers = HttpApiBuilder.group(
  TasukiApi,
  "me",
  Effect.fn(function* (handlers) {
    return handlers.handleAll({
      get: () => CurrentUser
    })
  })
)
