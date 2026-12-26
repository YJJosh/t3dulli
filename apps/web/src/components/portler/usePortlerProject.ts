import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  PORTLER_FAILURE_TITLES,
  portlerShareQuestion,
} from "@t3tools/client-runtime/state/portler";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  PortlerProject,
  PortlerRunInput,
  PortlerService,
  PortlerShareTarget,
} from "@t3tools/contracts/portler";
import { listensOnLoopback } from "@t3tools/shared/hostClassification";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { resolveReachableExternalServerUrl } from "../../browser/browserTargetResolver";
import { requestConfirmDialog } from "../../confirmDialog";
import { isElectron } from "../../env";
import { portlerEnvironment } from "../../state/portler";
import { useAtomCommand } from "../../state/use-atom-command";
import { useOpenServerExternally } from "../preview/useOpenServerExternally";
import { stackedThreadToast, toastManager } from "../ui/toast";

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
        title: m(PORTLER_FAILURE_TITLES[action]),
        description: thrownErrorMessage(error, m) ?? String(error),
      }),
    );
  };

  /** Portler cannot move a running service to another network, so what runs is started again. */
  const share = async (target: PortlerShareTarget) => {
    const question = portlerShareQuestion(project, target);
    if (question === null) return run("up", { share: target });
    const confirmed =
      (await requestConfirmDialog(`${m(question.title)} ${m(question.detail)}`, {
        initialFocus: "confirm",
      })) ?? true;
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
      if (url === null || !canReach({ ...service, url })) return;
      const parsed = new URL(url);
      const urlPort = Number(parsed.port) || (parsed.protocol === "https:" ? 443 : 80);
      await openExternally({ port: port ?? urlPort, url });
    },
  };
}

export type PortlerProjectControls = ReturnType<typeof usePortlerProject>;
