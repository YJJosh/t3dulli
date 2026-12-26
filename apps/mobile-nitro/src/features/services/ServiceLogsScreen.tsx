import { useAtomValue } from "@effect/atom-react";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg } from "gt-i18n";
import { useRoute } from "nitro-ui-navigation";
import { Text } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import type { DetailRoutes } from "../../routes.ts";
import { portlerEnvironment } from "../../state/portler.ts";
import { useAppearanceTypography } from "../../ui/fonts.ts";
import { useTheme } from "../../ui/theme.ts";
import { Note, SettingsPage } from "../settings/controls.tsx";

export function ServiceLogsScreen() {
  const { environmentId, dir, service } = useRoute().params as DetailRoutes["ServiceLogs"];
  const theme = useTheme();
  const { monoFont } = useAppearanceTypography();
  const m = useMessages();
  const result = useAtomValue(portlerEnvironment.logs({ environmentId, input: { dir, service } }));
  const logs = AsyncResult.getOrElse(result, () => null);
  const error = AsyncResult.isFailure(result) ? Cause.squash(result.cause) : null;
  return (
    <SettingsPage>
      {logs === null ? (
        <Note>{error instanceof Error ? error.message : m(msg("Loading logs…"))}</Note>
      ) : logs.text === "" ? (
        <Note>{m(msg("No output yet"))}</Note>
      ) : (
        <Text
          fontSize={12}
          {...(monoFont === undefined ? {} : { font: monoFont })}
          color={theme.foreground}
          numberOfLines={0}
        >
          {logs.text}
        </Text>
      )}
      {logs !== null && error instanceof Error ? <Note tone="danger">{error.message}</Note> : null}
    </SettingsPage>
  );
}
