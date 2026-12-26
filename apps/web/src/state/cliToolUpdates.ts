import { useAtomValue } from "@effect/atom-react";
import { hasCliToolUpdate } from "@t3tools/client-runtime/state/cli-tools";
import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type CliToolId } from "@t3tools/contracts/cliTools";
import * as Equal from "effect/Equal";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { cliToolsEnvironment } from "./cliTools";
import { environmentAtomList, environmentIdsKey } from "./environmentAtomList";
import { useEnvironments } from "./environments";
import { useEnvironmentsWithScope } from "./session";

const outdatedToolsAtom = environmentAtomList(
  "cli-tools:outdated",
  Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get): ReadonlyArray<CliToolId> => {
      const list = get(cliToolsEnvironment.list({ environmentId, input: {} }));
      return AsyncResult.isSuccess(list)
        ? list.value.tools.filter(hasCliToolUpdate).map((tool) => tool.id)
        : [];
    }).pipe(
      Atom.withEquality<ReadonlyArray<CliToolId>>(Equal.equals),
      Atom.withLabel(`cli-tools:outdated:${environmentId}`),
    ),
  ),
);

/** Connected machines whose Workler or Portler has a newer version T3 Code can install. */
export function useCliToolUpdates(): ReadonlyArray<{
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly tools: ReadonlyArray<CliToolId>;
}> {
  const { environments } = useEnvironments();
  const manageableIds = useEnvironmentsWithScope(environments, AuthProvidersManageScope);
  const machines = environments.filter(
    ({ connection, environmentId, serverConfig }) =>
      connection.phase === "connected" &&
      manageableIds.has(environmentId) &&
      serverConfig?.environment.capabilities.portler === true,
  );
  const outdated = useAtomValue(
    outdatedToolsAtom(environmentIdsKey(machines.map(({ environmentId }) => environmentId))),
  );
  return machines.flatMap(({ environmentId, label }, index) => {
    const tools = outdated[index] ?? [];
    return tools.length === 0 ? [] : [{ environmentId, label, tools }];
  });
}
