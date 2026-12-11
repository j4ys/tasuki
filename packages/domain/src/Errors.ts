import { Schema } from "effect"

/** The user is signed in but lacks the permission for this action. */
export class Forbidden extends Schema.TaggedError<Forbidden>()(
  "Forbidden",
  { message: Schema.String },
  { httpApiStatus: 403 }
) {}

/**
 * The resource doesn't exist, or the user can't see it. The two cases are
 * deliberately indistinguishable, so private data isn't revealed.
 */
export class NotFound extends Schema.TaggedError<NotFound>()(
  "NotFound",
  { message: Schema.String },
  { httpApiStatus: 404 }
) {}

/** The request conflicts with current state, e.g. a slug that is already taken. */
export class Conflict extends Schema.TaggedError<Conflict>()(
  "Conflict",
  { message: Schema.String },
  { httpApiStatus: 409 }
) {}

/** The request is well-formed but breaks a rule the schema can't express. */
export class ValidationError extends Schema.TaggedError<ValidationError>()(
  "ValidationError",
  { message: Schema.String },
  { httpApiStatus: 400 }
) {}
