import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { CLI_TOOL_NAMES, hasCliToolUpdate } from "@t3tools/client-runtime/state/cli-tools";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { CliToolId, CliToolStatus } from "@t3tools/contracts/cliTools";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { cliToolsEnvironment } from "../../state/cliTools";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSection } from "./components/SettingsSection";

/** Workler and Portler on one machine: which version runs there, and installing or updating it. */
export function CliToolsSection({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const m = useMessages();
  const list = useEnvironmentQuery(cliToolsEnvironment.list({ environmentId, input: {} }));
  const canUpdate = useAtomValue(cliToolsEnvironment.update.permissionAtom(environmentId));
  const update = useAtomCommand(cliToolsEnvironment.update, { reportFailure: false });
  const [updating, setUpdating] = useState<CliToolId | null>(null);
  if (list.data === null) return null;

  const change = async (tool: CliToolStatus) => {
    const name = CLI_TOOL_NAMES[tool.id];
    setUpdating(tool.id);
    const result = await update({ environmentId, input: { tool: tool.id } });
    setUpdating(null);
    if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
    const error = squashAtomCommandFailure(result);
    Dialog.alert(
      tool.version === null ? gt`Could not install ${{ name }}` : gt`Could not update ${{ name }}`,
      errorDisplayMessage(error, m) ?? String(error),
    );
  };

  return (
    <SettingsSection title={gt`Tools`}>
      {list.data.tools.map((tool) => {
        const name = CLI_TOOL_NAMES[tool.id];
        const installs = tool.version === null && tool.change === "install";
        return (
          <View key={tool.id}>
            <ListRowLayout
              label={name}
              description={
                tool.version === null
                  ? tool.change === "unsupported"
                    ? gt`Not available for this machine`
                    : gt`Not installed`
                  : tool.updateAvailable && tool.latestVersion !== null
                    ? gt`${{ version: tool.version }} · Latest ${{ latest: tool.latestVersion }}`
                    : tool.version
              }
            />
            {installs || hasCliToolUpdate(tool) ? (
              <ListActionRow
                icon={installs ? "arrow.down.circle" : "arrow.up.circle"}
                label={installs ? gt`Install ${{ name }}` : gt`Update ${{ name }}`}
                disabled={!canUpdate || updating !== null}
                loading={updating === tool.id}
                onPress={() => void change(tool)}
              />
            ) : null}
          </View>
        );
      })}
    </SettingsSection>
  );
}
