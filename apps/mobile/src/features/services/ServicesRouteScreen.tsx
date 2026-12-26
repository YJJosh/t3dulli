import type { StaticScreenProps } from "@react-navigation/native";
import { groupPortlerProjects } from "@t3tools/client-runtime/state/portler";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useEnvironments } from "../../state/environments";
import { portlerEnvironment } from "../../state/portler";
import { useEnvironmentQuery } from "../../state/query";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { PortlerProjectSection } from "./PortlerProjectSection";

function ServicesScreen({ children }: { readonly children: ReactNode }) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  return (
    <SettingsScreen
      title={gt({ context: "page listing the dev services on every machine" })`Services`}
    >
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {children}
      </ScreenScrollView>
    </SettingsScreen>
  );
}

/** What Portler runs on every connected machine. */
export function ServicesRouteScreen() {
  const gt = useGT();
  const { environments } = useEnvironments();
  const machines = environments.filter(
    (environment) =>
      environment.connection.phase === "connected" &&
      environment.serverConfig?.environment.capabilities.portler === true,
  );
  return (
    <ServicesScreen>
      {machines.length === 0 ? (
        <EmptyState
          variant="plain"
          title={gt`No machine connected`}
          detail={gt`Connect a machine to see the services that Portler runs on it.`}
        />
      ) : (
        machines.map((machine) => (
          <View key={machine.environmentId} className="gap-4">
            <Text accessibilityRole="header" textRole="headline" className="px-2 font-t3-bold">
              {machine.label}
            </Text>
            <MachineServices environmentId={machine.environmentId} />
          </View>
        ))
      )}
    </ServicesScreen>
  );
}

/** What Portler runs in one thread's folder. */
export function ThreadServicesRouteScreen({
  route,
}: StaticScreenProps<{ readonly environmentId: EnvironmentId; readonly cwd: string }>) {
  return (
    <ServicesScreen>
      <MachineServices environmentId={route.params.environmentId} dir={route.params.cwd} />
    </ServicesScreen>
  );
}

function MachineServices({
  environmentId,
  dir,
}: {
  readonly environmentId: EnvironmentId;
  readonly dir?: string;
}) {
  const gt = useGT();
  const [showStopped, setShowStopped] = useState(false);
  const snapshot = useEnvironmentQuery(
    portlerEnvironment.snapshot({ environmentId, input: dir === undefined ? {} : { dir } }),
  );
  if (snapshot.data === null) {
    return <Note>{snapshot.error ?? <T>Looking for services…</T>}</Note>;
  }
  if (!snapshot.data.installed) {
    return (
      <Note>
        <T>Portler is not installed here. Install it on this environment's page in Settings.</T>
      </Note>
    );
  }
  const { active, stopped } = groupPortlerProjects(snapshot.data.projects);
  // A thread's folder has one project, so there is nothing to tuck away.
  const shown = dir !== undefined || showStopped ? [...active, ...stopped] : active;
  return (
    <>
      {shown.length === 0 ? (
        <Note>
          {dir === undefined ? (
            <T>Nothing runs right now.</T>
          ) : (
            <T>This folder has no portler.yml, so there is nothing to start.</T>
          )}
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
          label={showStopped ? gt`Hide stopped` : gt`Show stopped (${{ count: stopped.length }})`}
          onPress={() => setShowStopped((shown) => !shown)}
        />
      ) : null}
    </>
  );
}

function Note({ children }: { readonly children: ReactNode }) {
  return (
    <Text textRole="footnote" className="px-2 text-foreground-muted">
      {children}
    </Text>
  );
}
