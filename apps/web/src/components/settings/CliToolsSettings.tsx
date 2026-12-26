import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { CLI_TOOL_NAMES, hasCliToolUpdate } from "@t3tools/client-runtime/state/cli-tools";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { CliToolId, CliToolStatus } from "@t3tools/contracts/cliTools";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import { useState } from "react";

import { cliToolsEnvironment } from "../../state/cliTools";
import type { EnvironmentPresentation } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { SettingsRow } from "./settingsLayout";

const DESCRIPTIONS: Record<CliToolId, string> = {
  workler: msg("Creates the isolated checkouts that threads work in."),
  portler: msg("Runs a project's dev services and shares them on Tailscale."),
};

/** Workler and Portler on each machine: which version runs there, and installing or updating it. */
export function CliToolsSettingsRows({
  environments,
}: {
  readonly environments: ReadonlyArray<EnvironmentPresentation>;
}) {
  const supported = environments.filter(
    (environment) => environment.serverConfig?.environment.capabilities.portler === true,
  );
  return supported.map((environment) => (
    <MachineCliTools
      key={environment.environmentId}
      environmentId={environment.environmentId}
      machine={supported.length > 1 ? environment.label : null}
    />
  ));
}

function MachineCliTools({
  environmentId,
  machine,
}: {
  readonly environmentId: EnvironmentId;
  readonly machine: string | null;
}) {
  const list = useEnvironmentQuery(cliToolsEnvironment.list({ environmentId, input: {} }));
  return (list.data?.tools ?? []).map((tool) => (
    <CliToolRow key={tool.id} environmentId={environmentId} machine={machine} tool={tool} />
  ));
}

function CliToolRow({
  environmentId,
  machine,
  tool,
}: {
  readonly environmentId: EnvironmentId;
  readonly machine: string | null;
  readonly tool: CliToolStatus;
}) {
  const gt = useGT();
  const m = useMessages();
  const name = CLI_TOOL_NAMES[tool.id];
  const canUpdate = useAtomValue(cliToolsEnvironment.update.permissionAtom(environmentId));
  const updateTool = useAtomCommand(cliToolsEnvironment.update, { reportFailure: false });
  const [busy, setBusy] = useState(false);

  const update = async () => {
    setBusy(true);
    const result = await updateTool({ environmentId, input: { tool: tool.id } });
    setBusy(false);
    if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
    const error = squashAtomCommandFailure(result);
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title:
          tool.version === null
            ? gt`Could not install ${{ name }}`
            : gt`Could not update ${{ name }}`,
        description: thrownErrorMessage(error, m) ?? String(error),
      }),
    );
  };

  const outdated = hasCliToolUpdate(tool);
  return (
    <SettingsRow
      title={machine === null ? name : `${name} · ${machine}`}
      description={m(DESCRIPTIONS[tool.id])}
      status={
        tool.version === null ? (
          tool.change === "unsupported" ? (
            <T>Not available for this machine</T>
          ) : (
            <T>Not installed</T>
          )
        ) : tool.updateAvailable && tool.latestVersion !== null ? (
          tool.change === "managed-elsewhere" ? (
            <T>
              <Var>{tool.version}</Var> · <Var>{tool.latestVersion}</Var> is out. This copy belongs
              to a project or a source checkout, so update it there.
            </T>
          ) : (
            <T>
              <Var>{tool.version}</Var> · <Var>{tool.latestVersion}</Var> is out
            </T>
          )
        ) : tool.latestVersion === null ? (
          tool.version
        ) : (
          <T>
            <Var>{tool.version}</Var> · Up to date
          </T>
        )
      }
      control={
        outdated || (tool.version === null && tool.change === "install") ? (
          <Button
            size="sm"
            variant="outline"
            disabled={busy || !canUpdate}
            onClick={() => void update()}
          >
            {tool.version === null ? (
              busy ? (
                <T>Installing…</T>
              ) : (
                <T>Install</T>
              )
            ) : busy ? (
              <T>Updating…</T>
            ) : (
              <T>Update</T>
            )}
          </Button>
        ) : null
      }
    />
  );
}
