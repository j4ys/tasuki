import { Layer } from "effect"
import { Audit } from "./Audit.ts"
import { Authz } from "./Authz.ts"
import { BoardMembers } from "./BoardMembers.ts"
import { Boards } from "./Boards.ts"
import { Invitations } from "./Invitations.ts"
import { Members } from "./Members.ts"
import { Orgs } from "./Orgs.ts"
import { Roles } from "./Roles.ts"

/**
 * All domain services. Requires `SqlClient`, `Mailer`, `AuthConfig` and
 * `Accounts`, so the entrypoint and tests choose the database, how email is
 * delivered and how sign-in accounts are created.
 */
export const ServicesLive = Layer.mergeAll(
  Invitations.layer,
  Members.layer,
  Boards.layer,
  BoardMembers.layer
).pipe(
  Layer.provideMerge(Orgs.layer),
  Layer.provideMerge(Roles.layer),
  Layer.provideMerge(Layer.mergeAll(Authz.layer, Audit.layer))
)
