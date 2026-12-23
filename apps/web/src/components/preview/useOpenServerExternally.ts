import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { AuthTerminalOperateScope, type EnvironmentId } from "@t3tools/contracts";
import { listensOnLoopback } from "@t3tools/shared/hostClassification";
import { useGT, useMessages } from "gt-react";

import {
  resolveExternalServerUrl,
  tunnelsEnvironmentLoopback,
} from "../../browser/browserTargetResolver";
import { readLocalApi } from "../../localApi";
import { useEnvironment } from "../../state/environments";
import {
  canForwardPorts,
  forwardedUrl,
  forwardPort,
  useForwardLocality,
} from "../../state/portForwards";
import { useEnvironmentScope } from "../../state/session";
import { stackedThreadToast, toastManager } from "../ui/toast";

/** Opens a dev server of any environment in this machine's own browser. */
export function useOpenServerExternally(environmentId: EnvironmentId) {
  const m = useMessages();
  const gt = useGT();
  const environment = useEnvironment(environmentId);
  const canOperateTerminal = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  const forwardable =
    canOperateTerminal &&
    environment?.connection.phase === "connected" &&
    canForwardPorts(environment);
  const locality = useForwardLocality(forwardable ? environmentId : null);

  const reportFailure = (title: string, error: unknown) => {
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title,
        description: thrownErrorMessage(error, m) ?? String(error),
      }),
    );
  };

  const openExternally = async (server: { readonly port: number; readonly url: string }) => {
    // This machine's browser reaches another environment's loopback only through a forward.
    // Starting a forward runs the probe; only a confirmed local environment opens directly.
    const forwarding =
      forwardable && locality !== "local" && listensOnLoopback(new URL(server.url).hostname);
    const url = forwarding
      ? await forwardPort(environmentId, server.port, m).then(
          (forward) => forwardedUrl(forward, server.url),
          (error: unknown) => {
            reportFailure(gt`Could not forward port ${{ port: server.port }}`, error);
            return null;
          },
        )
      : resolveExternalServerUrl(environmentId, server.url);
    if (url === null) return;
    // Without a forward, a remote environment's localhost would open this machine's instead.
    if (
      !forwarding &&
      locality !== "local" &&
      tunnelsEnvironmentLoopback(environment?.entry.target) &&
      listensOnLoopback(new URL(url).hostname)
    ) {
      reportFailure(
        gt`Unable to open in browser`,
        new Error(
          gt`localhost:${{ port: server.port }} runs on another machine, and port forwarding isn't available for it right now.`,
        ),
      );
      return;
    }
    await readLocalApi()
      ?.shell.openExternal(url)
      .catch((error: unknown) => reportFailure(gt`Unable to open in browser`, error));
  };

  return { openExternally, locality, reportFailure };
}
