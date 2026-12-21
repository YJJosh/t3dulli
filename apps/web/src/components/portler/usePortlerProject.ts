import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { isPortlerServiceUp } from "@t3tools/client-runtime/state/portler";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  PortlerProject,
  PortlerRunInput,
  PortlerService,
  PortlerShareTarget,
} from "@t3tools/contracts";
import { listensOnLoopback } from "@t3tools/shared/hostClassification";
import { msg, part, plural, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { resolveReachableExternalServerUrl } from "../../browser/browserTargetResolver";
import { requestConfirmDialog } from "../../confirmDialog";
import { isElectron } from "../../env";
import { portlerEnvironment } from "../../state/portler";
import { useAtomCommand } from "../../state/use-atom-command";
import { useOpenServerExternally } from "../preview/useOpenServerExternally";
import { stackedThreadToast, toastManager } from "../ui/toast";

const FAILURE_TITLES = {
  up: msg("Could not start the services"),
  down: msg("Could not stop the services"),
  restart: msg("Could not restart the services"),
  share: msg("Could not change sharing"),
} as const;

/** Whether this browser can load a service that only listens on the environment's own localhost. */
function reachesLocalhostOf(environmentId: EnvironmentId, url: string): boolean {
  try {
    return listensOnLoopback(
      new URL(resolveReachableExternalServerUrl(environmentId, url)).hostname,
    );
  } catch {
    return false;
  }
}

export function usePortlerProject(environmentId: EnvironmentId, project: PortlerProject) {
  const gt = useGT();
  const m = useMessages();
  const canRun = useAtomValue(portlerEnvironment.run.permissionAtom(environmentId));
  const runCommand = useAtomCommand(portlerEnvironment.run, { reportFailure: false });
  const { openExternally } = useOpenServerExternally(environmentId);
  const [pending, setPending] = useState<PortlerRunInput["action"] | null>(null);

  const run = async (
    action: PortlerRunInput["action"],
    options: {
      readonly services?: ReadonlyArray<string>;
      readonly share?: PortlerShareTarget;
    } = {},
  ) => {
    setPending(action);
    const result = await runCommand({
      environmentId,
      input: {
        dir: project.dir,
        action,
        services: [...(options.services ?? [])],
        ...(options.share === undefined ? {} : { share: options.share }),
      },
    });
    setPending(null);
    if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
    const error = squashAtomCommandFailure(result);
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: m(FAILURE_TITLES[action]),
        description: thrownErrorMessage(error, m) ?? String(error),
      }),
    );
  };

  /** Portler cannot move a running service to another network, so what runs is started again. */
  const share = async (target: PortlerShareTarget) => {
    const running = project.services.filter(isPortlerServiceUp).length;
    if (running === 0) return run("up", { share: target });
    const confirmed =
      (await requestConfirmDialog(
        target === "tailscale"
          ? gt`Share ${{ project: project.name }} on Tailscale? ${plural(
              { count: running },
              {
                one: part`${{ count: running }} running service restarts.`,
                other: part`${{ count: running }} running services restart.`,
              },
            )} Every device in your tailnet can then open them.`
          : gt`Stop sharing ${{ project: project.name }}? ${plural(
              { count: running },
              {
                one: part`${{ count: running }} running service restarts.`,
                other: part`${{ count: running }} running services restart.`,
              },
            )}`,
        { initialFocus: "confirm" },
      )) ?? true;
    if (confirmed) await run("share", { share: target });
  };

  /** False, after saying why, when the service's address only works on the environment's machine. */
  const canReach = (service: PortlerService & { readonly url: string }) => {
    if (
      isElectron ||
      !listensOnLoopback(new URL(service.url).hostname) ||
      reachesLocalhostOf(environmentId, service.url)
    ) {
      return true;
    }
    toastManager.add(
      stackedThreadToast({
        type: "info",
        title: gt`${{ service: service.name }} only runs on its own machine`,
        description: gt`Share the project on Tailscale to open it from here.`,
      }),
    );
    return false;
  };

  return {
    project,
    environmentId,
    canRun,
    busy: pending !== null || project.starting,
    pending,
    run,
    share,
    canReach,
    openExternally: async (service: PortlerService) => {
      const { port, url } = service;
      if (port === null || url === null || !canReach({ ...service, url })) return;
      await openExternally({ port, url });
    },
  };
}

export type PortlerProjectControls = ReturnType<typeof usePortlerProject>;
