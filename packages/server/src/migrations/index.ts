import m0001 from "./0001_extensions.ts"
import m0002 from "./0002_auth.ts"
import m0003 from "./0003_orgs.ts"
import m0004 from "./0004_usernames.ts"
import m0005 from "./0005_boards.ts"
import m0006 from "./0006_tasks.ts"
import m0007 from "./0007_task_types.ts"
import m0008 from "./0008_type_hierarchy.ts"
import m0009 from "./0009_collaboration.ts"

// Keys are `<id>_<name>`; migrations run once, in id order. Never edit or
// reorder an applied migration — add a new one instead.
export const migrations = {
  "0001_extensions": m0001,
  "0002_auth": m0002,
  "0003_orgs": m0003,
  "0004_usernames": m0004,
  "0005_boards": m0005,
  "0006_tasks": m0006,
  "0007_task_types": m0007,
  "0008_type_hierarchy": m0008,
  "0009_collaboration": m0009
}
