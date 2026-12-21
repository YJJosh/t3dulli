import { type PortlerProject, type PortlerService, WS_METHODS } from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

export function createPortlerEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    snapshot: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:portler:snapshot",
      tag: WS_METHODS.subscribePortler,
      // The server polls Portler for as long as this is mounted.
      idleTtlMs: 0,
    }),
    logs: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:portler:logs",
      tag: WS_METHODS.portlerLogs,
      idleTtlMs: 0,
      staleTimeMs: 0,
      refreshIntervalMs: 2_000,
    }),
    run: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:portler:run",
      tag: WS_METHODS.portlerRun,
    }),
  };
}

export const isPortlerServiceUp = (service: PortlerService) =>
  service.status === "running" || service.status === "unknown";

/** The network the project is shared on, or null when only its own machine reaches it. */
export const portlerShare = (project: PortlerProject): string | null =>
  project.services.find((service) => service.share !== null && isPortlerServiceUp(service))
    ?.share ?? null;

export interface PortlerProjectGroups {
  readonly active: ReadonlyArray<PortlerProject>;
  readonly stopped: ReadonlyArray<PortlerProject>;
}

/** Checkouts of one project stay together, its main one first. */
export function groupPortlerProjects(
  projects: ReadonlyArray<PortlerProject>,
): PortlerProjectGroups {
  const sorted = [...projects].sort(
    (a, b) =>
      a.name.localeCompare(b.name) ||
      a.mainDir.localeCompare(b.mainDir) ||
      Number(a.checkoutName !== null) - Number(b.checkoutName !== null) ||
      (a.checkoutName ?? a.dir).localeCompare(b.checkoutName ?? b.dir),
  );
  const isActive = (project: PortlerProject) =>
    project.starting ||
    project.services.some(
      (service) => service.status === "starting" || isPortlerServiceUp(service),
    );
  return {
    active: sorted.filter(isActive),
    stopped: sorted.filter((project) => !isActive(project)),
  };
}
