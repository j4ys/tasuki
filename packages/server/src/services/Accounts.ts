import { UserId } from "@tasuki/domain/Auth"
import { Conflict } from "@tasuki/domain/Errors"
import { isAPIError } from "better-auth/api"
import { Context, Effect, Layer } from "effect"
import { BetterAuth } from "../Auth.ts"

export interface NewPasswordAccount {
  readonly email: string
  readonly name: string
  readonly username: string
  readonly password: string
}

/** Creates sign-in accounts through Better Auth, so passwords are hashed its way. */
export class Accounts extends Context.Service<
  Accounts,
  {
    readonly createPasswordAccount: (input: NewPasswordAccount) => Effect.Effect<UserId, Conflict>
  }
>()("tasuki/server/Accounts") {
  static readonly layer = Layer.effect(
    Accounts,
    Effect.gen(function* () {
      const auth = yield* BetterAuth
      const createPasswordAccount = Effect.fn("Accounts.createPasswordAccount")(function* (
        input: NewPasswordAccount
      ) {
        const result = yield* Effect.tryPromise({
          // Called in-process, so the blocked public sign-up route doesn't apply.
          try: () => auth.api.signUpEmail({ body: input }),
          catch: (error) => error
        }).pipe(
          Effect.catch((error) =>
            // Better Auth reports a taken username or email as a client error.
            isAPIError(error) && error.statusCode < 500
              ? Effect.fail(
                  new Conflict({
                    message:
                      error.body?.code === "USERNAME_IS_ALREADY_TAKEN"
                        ? "That username is taken. Choose another one."
                        : (error.body?.message ?? "Couldn't create the account.")
                  })
                )
              : Effect.die(error)
          )
        )
        return UserId.make(result.user.id)
      })
      return Accounts.of({ createPasswordAccount })
    })
  )
}
