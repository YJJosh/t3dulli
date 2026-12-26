import { useNavigation } from "@react-navigation/native";
import {
  isPortlerServiceUp,
  PORTLER_STATUS_LABELS,
  portlerServiceAddress,
  portlerShare,
} from "@t3tools/client-runtime/state/portler";
import { AuthTerminalReadScope } from "@t3tools/contracts/auth";
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  type PortlerProject,
  type PortlerService,
  type PortlerServiceStatus,
} from "@t3tools/contracts/portler";
import { useGT, useMessages } from "gt-react-native";
import type { ComponentProps } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { Menu } from "../../components/ui/Menu";
import { RowPressable } from "../../components/ui/RowPressable";
import { cn } from "../../lib/cn";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { useEnvironmentScope } from "../../state/session";
import { type PortlerProjectControls, usePortlerProject } from "./usePortlerProject";

const STATUS_DOTS: Record<PortlerServiceStatus, string> = {
  running: "bg-adaptive-emerald-600-400",
  starting: "bg-warning-foreground",
  stopped: "bg-subtle-strong",
  dead: "bg-danger-foreground",
  unknown: "bg-warning-foreground",
};

interface MenuItem {
  readonly id: string;
  readonly title: string;
  readonly image: string;
  readonly run: () => void;
}

function MoreMenu({ label, items }: { readonly label: string; readonly items: MenuItem[] }) {
  return (
    <Menu
      title={label}
      actions={items.map(({ id, title, image }) => ({ id, title, image }))}
      onPressAction={({ nativeEvent }) =>
        items.find((item) => item.id === nativeEvent.event)?.run()
      }
    >
      <View
        accessible
        accessibilityRole="button"
        accessibilityLabel={label}
        className="size-11 items-center justify-center"
      >
        <SymbolView
          name="ellipsis"
          size={18}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      </View>
    </Menu>
  );
}

/** One checkout's services: tap one to open it. */
export function PortlerProjectSection({
  environmentId,
  project,
}: {
  readonly environmentId: EnvironmentId;
  readonly project: PortlerProject;
}) {
  const gt = useGT();
  const controls = usePortlerProject(environmentId, project);
  const { run, share } = controls;
  const up = project.services.filter(isPortlerServiceUp);
  const shared = portlerShare(project) !== null;
  const items: MenuItem[] = [];
  if (up.length < project.services.length || project.services.length === 0) {
    items.push({
      id: "start",
      title: gt`Start all`,
      image: "play.fill",
      run: () => void run("up"),
    });
  }
  if (up.length > 0) {
    items.push(
      {
        id: "restart",
        title: gt`Restart all`,
        image: "arrow.clockwise",
        run: () => void run("restart"),
      },
      { id: "stop", title: gt`Stop all`, image: "stop.fill", run: () => void run("down") },
    );
  }
  items.push(
    shared
      ? { id: "unshare", title: gt`Stop sharing`, image: "lock", run: () => share("none") }
      : {
          id: "share",
          title: up.length > 0 ? gt`Share on Tailscale` : gt`Start and share on Tailscale`,
          image: "globe",
          run: () => share("tailscale"),
        },
  );
  return (
    <ListSection
      title={
        project.checkoutName === null ? project.name : `${project.name} · ${project.checkoutName}`
      }
      trailing={
        controls.busy ? (
          <View className="size-11 items-center justify-center">
            <AppActivityIndicator />
          </View>
        ) : controls.canRun ? (
          <MoreMenu label={gt`Actions for ${{ project: project.name }}`} items={items} />
        ) : null
      }
      footer={project.configError ?? undefined}
    >
      {project.services.length === 0 ? (
        <Text textRole="footnote" className="px-4 py-4 text-foreground-muted">
          {gt`Nothing runs here yet.`}
        </Text>
      ) : (
        project.services.map((service) => (
          <ServiceRow
            key={service.name}
            environmentId={environmentId}
            project={project}
            service={service}
            controls={controls}
          />
        ))
      )}
    </ListSection>
  );
}

function ServiceRow({
  environmentId,
  project,
  service,
  controls,
}: {
  readonly environmentId: EnvironmentId;
  readonly project: PortlerProject;
  readonly service: PortlerService;
  readonly controls: PortlerProjectControls;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const { run, busy, canRun } = controls;
  const canReadLogs = useEnvironmentScope(environmentId, AuthTerminalReadScope);
  const { url } = service;
  const up = isPortlerServiceUp(service);
  const openable = up && url !== null;
  const description = [
    service.status === "running" ? null : m(PORTLER_STATUS_LABELS[service.status]),
    up ? portlerServiceAddress(service) : null,
    up && service.share !== null
      ? service.share === "tailscale"
        ? "Tailscale"
        : gt({ context: "a dev server other devices can open" })`Shared`
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const items: MenuItem[] = [];
  if (openable) {
    items.push({
      id: "copy",
      title: gt`Copy link`,
      image: "doc.on.doc",
      run: () => copyTextWithHaptic(url),
    });
  }
  if (canReadLogs) {
    items.push({
      id: "logs",
      title: gt`Show logs`,
      image: "text.alignleft",
      run: () =>
        navigation.navigate("ServiceLogs", {
          environmentId,
          dir: project.dir,
          service: service.name,
        }),
    });
  }
  if (canRun && !busy) {
    if (up) {
      items.push(
        {
          id: "restart",
          title: gt({ context: "verb, restart one dev service" })`Restart`,
          image: "arrow.clockwise",
          run: () => void run("restart", { services: [service.name] }),
        },
        {
          id: "stop",
          title: gt({ context: "verb, stop one dev service" })`Stop`,
          image: "stop.fill",
          run: () => void run("down", { services: [service.name] }),
        },
      );
    } else {
      items.push({
        id: "start",
        title: gt({ context: "verb, start one dev service" })`Start`,
        image: "play.fill",
        run: () =>
          void run("up", {
            services: [service.name],
          }),
      });
    }
  }
  const row: ComponentProps<typeof ListRowLayout> = {
    label: service.name,
    description,
    leading:
      service.status === "starting" ? (
        <AppActivityIndicator />
      ) : (
        <View className={cn("size-2.5 rounded-full", STATUS_DOTS[service.status])} />
      ),
  };
  return (
    <View className="flex-row items-center pr-1">
      <RowPressable
        accessibilityRole={openable ? "link" : "text"}
        accessibilityLabel={[service.name, m(PORTLER_STATUS_LABELS[service.status]), description]
          .filter(Boolean)
          .join(", ")}
        disabled={!openable}
        onPress={() => void controls.open(service)}
        className="min-w-0 flex-1 bg-grouped-card"
      >
        <ListRowLayout {...row} />
      </RowPressable>
      {items.length > 0 ? (
        <MoreMenu label={gt`Actions for ${{ service: service.name }}`} items={items} />
      ) : null}
    </View>
  );
}
