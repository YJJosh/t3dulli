import { useAtomValue } from "@effect/atom-react";
import { CLI_TOOL_NAMES, hasCliToolUpdate } from "@t3tools/client-runtime/state/cli-tools";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { CliToolId } from "@t3tools/contracts/cliTools";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg } from "gt-i18n";
import { useState } from "react";
import { View } from "nitro-ui-renderer";

import { m as mNow, useMessages } from "../../i18n/messages.ts";
import { cliToolsEnvironment } from "../../state/cliTools.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { GroupedSection } from "../../ui/Grouped.tsx";
import { ActionRow, Note, TextBlock } from "./controls.tsx";
import { failureText } from "./EnvironmentSections.tsx";

/** Workler and Portler on one machine, like apps/mobile's CliToolsSection. */
export function CliToolsSection(props: { readonly environmentId: EnvironmentId }) {
  const { environmentId } = props;
  const m = useMessages();
  const list = AsyncResult.getOrElse(
    useAtomValue(cliToolsEnvironment.list({ environmentId, input: {} })),
    () => null,
  );
  const canUpdate = useAtomValue(cliToolsEnvironment.update.permissionAtom(environmentId));
  const [updating, setUpdating] = useState<CliToolId | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (list === null) return null;

  const change = async (tool: CliToolId) => {
    setUpdating(tool);
    setError(null);
    const result = await runAtomCommand(appAtomRegistry, cliToolsEnvironment.update, {
      environmentId,
      input: { tool },
    });
    setUpdating(null);
    setError(failureText(result, mNow));
  };

  return (
    <GroupedSection title={m(msg("Tools"))}>
      {list.tools.map((tool) => {
        const name = CLI_TOOL_NAMES[tool.id];
        const installs = tool.version === null && tool.change === "install";
        return (
          <View key={tool.id}>
            <TextBlock
              title={name}
              lines={[
                tool.version === null
                  ? tool.change === "unsupported"
                    ? m(msg("Not available for this machine"))
                    : m(msg("Not installed"))
                  : tool.updateAvailable && tool.latestVersion !== null
                    ? m(
                        msg`${{ version: tool.version }} · Latest ${{ latest: tool.latestVersion }}`,
                      )
                    : tool.version,
              ]}
            />
            {installs || hasCliToolUpdate(tool) ? (
              <ActionRow
                icon={installs ? "arrow.down.circle" : "arrow.up.circle"}
                title={installs ? m(msg`Install ${{ name }}`) : m(msg`Update ${{ name }}`)}
                busy={updating === tool.id}
                disabled={!canUpdate || updating !== null}
                onPress={() => void change(tool.id)}
              />
            ) : null}
          </View>
        );
      })}
      {error === null ? null : <Note tone="danger">{error}</Note>}
    </GroupedSection>
  );
}
