import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type CliToolId, type CliToolStatus } from "@t3tools/contracts/cliTools";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Effect from "effect/Effect";
import type * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { createEnvironmentRpcCommand, createEnvironmentRpcQueryAtomFamily } from "./runtime.ts";

/** Product names, which stay as they are in every language. */
export const CLI_TOOL_NAMES: Record<CliToolId, string> = {
  workler: "Workler",
  portler: "Portler",
};

export function createCliToolsEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const list = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:cli-tools:list",
    tag: WS_METHODS.cliToolsList,
    staleTimeMs: 5 * 60_000,
    refreshIntervalMs: 60 * 60_000,
  });
  const refreshList = (
    { environmentId }: { readonly environmentId: EnvironmentId },
    registry: AtomRegistry.AtomRegistry,
  ) => Effect.sync(() => registry.refresh(list({ environmentId, input: {} })));
  return {
    list,
    /** Looks the newest releases up again; `list` then has them. */
    check: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:cli-tools:check",
      tag: WS_METHODS.cliToolsList,
      onSettled: refreshList,
    }),
    update: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:cli-tools:update",
      tag: WS_METHODS.cliToolsUpdate,
      onSettled: refreshList,
    }),
  };
}

export const hasCliToolUpdate = (tool: CliToolStatus) =>
  tool.updateAvailable && tool.change === "update";
