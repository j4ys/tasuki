import { HttpApi, OpenApi } from "effect/http-api"
import { BoardMembersApi, BoardsApi } from "./Boards.ts"
import { InvitationsApi, PublicInvitationsApi } from "./Invitations.ts"
import { MeApi } from "./Me.ts"
import { MembersApi } from "./Members.ts"
import { OrgsApi } from "./Orgs.ts"
import { RolesApi } from "./Roles.ts"
import { LabelsApi, StatusesApi } from "./Statuses.ts"
import { SystemApi } from "./System.ts"
import { TasksApi } from "./Tasks.ts"
import { TaskTypesApi } from "./TaskTypes.ts"

/**
 * The Tasuki HTTP API contract, shared by the server (which implements it)
 * and the web app (which derives a typed client from it).
 */
export class TasukiApi extends HttpApi.make("tasuki")
  .add(SystemApi)
  .add(MeApi)
  .add(OrgsApi)
  .add(MembersApi)
  .add(RolesApi)
  .add(InvitationsApi)
  .add(PublicInvitationsApi)
  .add(BoardsApi)
  .add(BoardMembersApi)
  .add(StatusesApi)
  .add(LabelsApi)
  .add(TaskTypesApi)
  .add(TasksApi)
  .prefix("/api")
  .annotateMerge(OpenApi.annotations({ title: "Tasuki API" })) {}
