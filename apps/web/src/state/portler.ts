import { createPortlerEnvironmentAtoms } from "@t3tools/client-runtime/state/portler";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { PortlerProject } from "@t3tools/contracts/portler";

import { connectionAtomRuntime } from "../connection/runtime";
import { useEnvironmentValue } from "./environments";
import { useEnvironmentQuery } from "./query";

export const portlerEnvironment = createPortlerEnvironmentAtoms(connectionAtomRuntime);

const NO_PROJECTS: ReadonlyArray<PortlerProject> = [];

/** The Portler projects in one checkout; none when its server is older than this feature. */
export function useCheckoutPortlerProjects(
  environmentId: EnvironmentId,
  cwd: string | null,
): ReadonlyArray<PortlerProject> {
  const supported = useEnvironmentValue(
    environmentId,
    (environment) => environment?.serverConfig?.environment.capabilities.portler === true,
  );
  const snapshot = useEnvironmentQuery(
    supported && cwd !== null
      ? portlerEnvironment.snapshot({ environmentId, input: { dir: cwd } })
      : null,
  );
  return snapshot.data?.projects ?? NO_PROJECTS;
}
