import type { StaticScreenProps } from "@react-navigation/native";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT } from "gt-react-native";
import { useRef } from "react";
import type { ScrollViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { portlerEnvironment } from "../../state/portler";
import { useEnvironmentQuery } from "../../state/query";
import { SettingsScreen } from "../settings/components/SettingsScreen";

export function ServiceLogsRouteScreen({
  route,
}: StaticScreenProps<{
  readonly environmentId: EnvironmentId;
  readonly dir: string;
  readonly service: string;
}>) {
  const { environmentId, dir, service } = route.params;
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const logs = useEnvironmentQuery(
    portlerEnvironment.logs({ environmentId, input: { dir, service } }),
  );
  const scroll = useRef<ScrollViewInstance>(null);
  // Follows new lines until the user scrolls up to read older ones.
  const following = useRef(true);
  return (
    <SettingsScreen title={gt`${{ service }} logs`}>
      <ScreenScrollView
        ref={scroll}
        scrollEventThrottle={64}
        onScroll={({ nativeEvent: { contentOffset, contentSize, layoutMeasurement } }) => {
          following.current = contentOffset.y + layoutMeasurement.height >= contentSize.height - 40;
        }}
        onContentSizeChange={() => {
          if (following.current) scroll.current?.scrollToEnd({ animated: false });
        }}
        contentInsetAdjustmentBehavior="automatic"
        className="flex-1"
        contentContainerClassName="px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {logs.data === null ? (
          <Text textRole="footnote" className="text-foreground-muted">
            {logs.error ?? <T>Loading logs…</T>}
          </Text>
        ) : logs.data.text === "" ? (
          <Text textRole="footnote" className="text-foreground-muted">
            <T>No output yet</T>
          </Text>
        ) : (
          <Text selectable className="font-mono text-xs text-foreground">
            {logs.data.text}
          </Text>
        )}
        {logs.data !== null && logs.error !== null ? (
          <Text textRole="footnote" className="pt-3 text-danger-foreground">
            {logs.error}
          </Text>
        ) : null}
      </ScreenScrollView>
    </SettingsScreen>
  );
}
