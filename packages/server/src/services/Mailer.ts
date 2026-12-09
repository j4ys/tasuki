import { Config, Context, Data, Effect, Layer, Option, Redacted, Ref } from "effect"
import nodemailer from "nodemailer"

export interface Email {
  readonly to: string
  readonly subject: string
  readonly text: string
  readonly html?: string
}

export class MailError extends Data.TaggedError("MailError")<{ readonly cause: unknown }> {}

/** Sends email. SMTP when `SMTP_URL` is set (Mailpit in dev), otherwise logs to the console. */
export class Mailer extends Context.Service<
  Mailer,
  {
    readonly send: (email: Email) => Effect.Effect<void, MailError>
  }
>()("tasuki/server/Mailer") {
  static readonly layer = Layer.effect(
    Mailer,
    Effect.gen(function* () {
      const smtpUrl = yield* Config.Redacted("SMTP_URL").pipe(Config.option)
      const from = yield* Config.String("MAIL_FROM").pipe(
        Config.withDefault("Tasuki <no-reply@tasuki.localhost>")
      )

      if (Option.isNone(smtpUrl)) {
        yield* Effect.logWarning("SMTP_URL is not set; emails will be logged instead of sent")
        return Mailer.of({
          send: (email) => Effect.logInfo(`Email to ${email.to}: ${email.subject}\n\n${email.text}`)
        })
      }

      const transport = yield* Effect.acquireRelease(
        Effect.sync(() => nodemailer.createTransport(Redacted.value(smtpUrl.value))),
        (transport) => Effect.sync(() => transport.close())
      )
      const send = Effect.fn("Mailer.send")(function* (email: Email) {
        yield* Effect.tryPromise({
          try: () => transport.sendMail({ from, ...email }),
          catch: (cause) => new MailError({ cause })
        })
      })
      return Mailer.of({ send })
    })
  )

  /** Records emails instead of sending them; read them back with `TestMailbox`. */
  static readonly layerTest = Layer.effect(
    Mailer,
    Effect.gen(function* () {
      const mailbox = yield* TestMailbox
      return Mailer.of({ send: (email) => Ref.update(mailbox, (sent) => [...sent, email]) })
    })
  )
}

/** Emails "sent" through `Mailer.layerTest`. */
export class TestMailbox extends Context.Service<TestMailbox, Ref.Ref<ReadonlyArray<Email>>>()(
  "tasuki/server/TestMailbox"
) {
  static readonly layer = Layer.effect(TestMailbox, Ref.make<ReadonlyArray<Email>>([]))
}
