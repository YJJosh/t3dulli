import { useAtomValue } from "@effect/atom-react";
import { groupPortlerProjects } from "@t3tools/client-runtime/state/portler";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg } from "gt-i18n";
import { useState } from "react";
import { useRoute } from "nitro-ui-navigation";
import { Text, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import type { DetailRoutes } from "../../routes.ts";
import { environmentPresentations } from "../../state/environments.ts";
import { portlerEnvironment } from "../../state/portler.ts";
import { Button } from "../../ui/Button.tsx";
import { useTheme } from "../../ui/theme.ts";
import { rem, useTextRoles } from "../../ui/typography.ts";
import { Note, SettingsPage } from "../settings/controls.tsx";
import { PortlerProjectSection } from "./PortlerProjectSection.tsx";

/** What Portler runs on every connected machine, like apps/mobile's ServicesRouteScreen. */
export function ServicesScreen() {
  const theme = useTheme();
  const size = useTextRoles();
  const m = useMessages();
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  const machines = [...presentations].filter(
    ([, presentation]) =>
      presentation.connection.phase === "connected" &&
      presentation.serverConfig?.environment.capabilities.portler === true,
  );
  return (
    <SettingsPage>
      {machines.length === 0 ? (
        <Note>{m(msg("Connect a machine to see the services that Portler runs on it."))}</Note>
      ) : (
        machines.map(([environmentId, presentation]) => (
          <View key={environmentId} layout={{ gap: rem(1) }}>
            <Text
              fontSize={size("headline")}
              fontWeight="bold"
              color={theme.foreground}
              layout={{ paddingLeft: rem(0.5) }}
            >
              {presentation.entry.target.label}
            </Text>
            <MachineServices environmentId={environmentId} />
          </View>
        ))
      )}
    </SettingsPage>
  );
}

/** What Portler runs in one thread's folder. */
export function ThreadServicesScreen() {
  const { environmentId, cwd } = useRoute().params as DetailRoutes["ThreadServices"];
  return (
    <SettingsPage>
      <MachineServices environmentId={environmentId} dir={cwd} />
    </SettingsPage>
  );
}

function MachineServices(props: { readonly environmentId: EnvironmentId; readonly dir?: string }) {
  const { environmentId, dir } = props;
  const m = useMessages();
  const [showStopped, setShowStopped] = useState(false);
  const result = useAtomValue(
    portlerEnvironment.snapshot({ environmentId, input: dir === undefined ? {} : { dir } }),
  );
  const snapshot = AsyncResult.getOrElse(result, () => null);
  if (snapshot === null) {
    const error = AsyncResult.isFailure(result) ? Cause.squash(result.cause) : null;
    return <Note>{error instanceof Error ? error.message : m(msg("Looking for services…"))}</Note>;
  }
  if (!snapshot.installed) {
    return (
      <Note>
        {m(
          msg("Portler is not installed here. Install it on this environment's page in Settings."),
        )}
      </Note>
    );
  }
  const { active, stopped } = groupPortlerProjects(snapshot.projects);
  // A thread's folder has one project, so there is nothing to tuck away.
  const shown = dir !== undefined || showStopped ? [...active, ...stopped] : active;
  return (
    <>
      {shown.length === 0 ? (
        <Note>
          {dir === undefined
            ? m(msg("Nothing runs right now."))
            : m(msg("This folder has no portler.yml, so there is nothing to start."))}
        </Note>
      ) : (
        shown.map((project) => (
          <PortlerProjectSection
            key={project.dir}
            environmentId={environmentId}
            project={project}
          />
        ))
      )}
      {dir === undefined && stopped.length > 0 ? (
        <Button
          tone="text"
          label={
            showStopped
              ? m(msg("Hide stopped"))
              : m(msg`Show stopped (${{ count: stopped.length }})`)
          }
          onPress={() => setShowStopped((value) => !value)}
        />
      ) : null}
    </>
  );
}
