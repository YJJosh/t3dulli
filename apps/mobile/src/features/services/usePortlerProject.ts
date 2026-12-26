import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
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
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { portlerEnvironment } from "../../state/portler";
import { useAtomCommand } from "../../state/use-atom-command";
import { loopbackUrlForDevice } from "../browser/browserTabs";

export function usePortlerProject(environmentId: EnvironmentId, project: PortlerProject) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const canRun = useAtomValue(portlerEnvironment.run.permissionAtom(environmentId));
  const runCommand = useAtomCommand(portlerEnvironment.run, { reportFailure: false });
  const [pending, setPending] = useState(false);

  const run = async (
    action: PortlerRunInput["action"],
    options: {
      readonly services?: ReadonlyArray<string>;
      readonly share?: PortlerShareTarget;
    } = {},
  ) => {
    setPending(true);
    const result = await runCommand({
      environmentId,
      input: {
        dir: project.dir,
        action,
        services: [...(options.services ?? [])],
        ...(options.share === undefined ? {} : { share: options.share }),
      },
    });
    setPending(false);
    if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
    const error = squashAtomCommandFailure(result);
    Dialog.alert(m(PORTLER_FAILURE_TITLES[action]), errorDisplayMessage(error, m) ?? String(error));
  };

  /** Portler cannot move a running service to another network, so what runs is started again. */
  const share = (target: PortlerShareTarget) => {
    const question = portlerShareQuestion(project, target);
    if (question === null) return void run("up", { share: target });
    Dialog.confirm({
      title: m(question.title),
      message: m(question.detail),
      confirmText:
        target === "tailscale"
          ? gt({ context: "verb, share dev services on a network" })`Share`
          : gt`Stop sharing`,
      onConfirm: () => void run("share", { share: target }),
    });
  };

  /** A shared service opens in the browser; one on the machine's localhost through its tunnel. */
  const open = async (service: PortlerService) => {
    if (service.url === null) return;
    const loopback = loopbackUrlForDevice(service.url);
    if (loopback !== null) {
      navigation.navigate("ThreadLocalPreview", { environmentId, url: loopback });
      return;
    }
    if (!(await tryOpenExternalUrl(service.url))) {
      Dialog.alert(gt`Could not open ${{ service: service.name }}`, service.url);
    }
  };

  return { canRun, busy: pending || project.starting, run, share, open };
}

export type PortlerProjectControls = ReturnType<typeof usePortlerProject>;
