import { Layer } from "effect"
import { Attachments } from "./Attachments.ts"
import { Audit } from "./Audit.ts"
import { Authz } from "./Authz.ts"
import { BoardMembers } from "./BoardMembers.ts"
import { Boards } from "./Boards.ts"
import { Comments } from "./Comments.ts"
import { Invitations } from "./Invitations.ts"
import { Members } from "./Members.ts"
import { Notifications } from "./Notifications.ts"
import { Orgs } from "./Orgs.ts"
import { Roles } from "./Roles.ts"
import { Labels, Statuses } from "./Statuses.ts"
import { Tasks } from "./Tasks.ts"
import { TaskTypes } from "./TaskTypes.ts"

/**
 * All domain services. Requires `SqlClient`, `Mailer`, `ObjectStorage`,
 * `AuthConfig` and `Accounts`, so the entrypoint and tests choose the database,
 * how email and file storage work, and how sign-in accounts are created.
 */
export const ServicesLive = Layer.mergeAll(
  Invitations.layer,
  Members.layer,
  Boards.layer,
  BoardMembers.layer,
  Statuses.layer,
  Labels.layer,
  TaskTypes.layer,
  Tasks.layer,
  Comments.layer,
  Attachments.layer
).pipe(
  Layer.provideMerge(Orgs.layer),
  Layer.provideMerge(Roles.layer),
  Layer.provideMerge(Layer.mergeAll(Authz.layer, Audit.layer, Notifications.layer))
)
