import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Repository checkouts record their Workler clone in repositories_json; the project folder's
// checkout has no JSON column of its own. Prefixed so an upstream column can never collide.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE task_folders ADD COLUMN dulli_project_workler_name TEXT`;
});
