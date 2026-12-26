import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isPortlerServiceUp,
  PORTLER_FAILURE_TITLES,
  PORTLER_STATUS_LABELS,
  portlerServiceAddress,
  portlerShare,
  portlerShareQuestion,
} from "@t3tools/client-runtime/state/portler";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AuthTerminalReadScope } from "@t3tools/contracts/auth";
import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  type PortlerProject,
  type PortlerRunInput,
  type PortlerService,
  type PortlerServiceStatus,
  type PortlerShareTarget,
} from "@t3tools/contracts/portler";
import { msg } from "gt-i18n";
import { type ReactNode, useState } from "react";
import { useNavigation } from "nitro-ui-navigation";
import type { StackNavigationProp } from "nitro-ui-navigation";
import { Text, View } from "nitro-ui-renderer";

import { m as mNow, useMessages } from "../../i18n/messages.ts";
import { copyText, openUrl } from "../../platform/native.ts";
import type { DetailRoutes } from "../../routes.ts";
import { portlerEnvironment } from "../../state/portler.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { useEnvironmentScope } from "../../state/server.ts";
import { ActivityIndicator } from "../../ui/ActivityIndicator.tsx";
import { GroupedRow, GroupedSection } from "../../ui/Grouped.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { type Theme, useTheme } from "../../ui/theme.ts";
import { rem, useTextRoles } from "../../ui/typography.ts";
import { alert, confirm } from "../../ui/uikit.ts";
import { loopbackUrlForDevice } from "../browser/browserTabs.ts";
import { openLocalPreview } from "../browser/openLocalPreview.ts";
import { EllipsisMenu, type EllipsisMenuItem } from "../settings/EllipsisMenu.tsx";

type Action = EllipsisMenuItem & { readonly run: () => void };

const DOT_LAYOUT = { width: 8, height: 8 } as const;
const ROW_LAYOUT = { flexDirection: "row", alignItems: "center", paddingRight: rem(1) } as const;
const PRESS_LAYOUT = {
  flex: 1,
  flexDirection: "row",
  alignItems: "center",
  gap: rem(0.75),
  minHeight: rem(3.5),
  paddingLeft: rem(1),
  paddingTop: rem(0.75),
  paddingBottom: rem(0.75),
} as const;

const statusColor = (theme: Theme, status: PortlerServiceStatus) =>
  status === "running"
    ? theme.online
    : status === "dead"
      ? theme.danger
      : status === "stopped"
        ? theme.tertiary
        : theme.warning;

function MoreMenu(props: { readonly label: string; readonly actions: ReadonlyArray<Action> }) {
  return (
    <EllipsisMenu
      accessibilityTitle={props.label}
      items={props.actions.map(({ run: _run, ...item }) => item)}
      onSelect={(id) => props.actions.find((action) => action.id === id)?.run()}
    />
  );
}

/** The menu sits beside the pressable part: a tap on a menu inside it would also open the service. */
function ServiceRow(props: {
  readonly name: string;
  readonly subtitle: string;
  readonly dotColor: string;
  readonly onPress?: () => void;
  readonly menu: ReactNode;
}) {
  const theme = useTheme();
  const size = useTextRoles();
  const content = (
    <>
      <View layout={DOT_LAYOUT} style={{ background: props.dotColor, cornerRadius: 4 }} />
      <View layout={{ flex: 1, gap: 4 }}>
        <Text
          fontSize={size("body")}
          color={theme.foreground}
          numberOfLines={1}
          iosRenderer="core-text"
        >
          {props.name}
        </Text>
        <Text fontSize={size("footnote")} color={theme.muted} numberOfLines={2}>
          {props.subtitle}
        </Text>
      </View>
    </>
  );
  return (
    <View layout={ROW_LAYOUT}>
      {props.onPress === undefined ? (
        <View layout={PRESS_LAYOUT}>{content}</View>
      ) : (
        <Pressable onPress={props.onPress} layout={PRESS_LAYOUT}>
          {content}
        </Pressable>
      )}
      {props.menu}
    </View>
  );
}

/** One checkout's services, like apps/mobile's PortlerProjectSection: tap one to open it. */
export function PortlerProjectSection(props: {
  readonly environmentId: EnvironmentId;
  readonly project: PortlerProject;
}) {
  const { environmentId, project } = props;
  const theme = useTheme();
  const m = useMessages();
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const canRun = useAtomValue(portlerEnvironment.run.permissionAtom(environmentId));
  const canReadLogs = useEnvironmentScope(environmentId, AuthTerminalReadScope);
  const [pending, setPending] = useState(false);
  const busy = pending || project.starting;
  const up = project.services.filter(isPortlerServiceUp);
  const shared = portlerShare(project) !== null;

  const run = async (
    action: PortlerRunInput["action"],
    options: {
      readonly services?: ReadonlyArray<string>;
      readonly share?: PortlerShareTarget;
    } = {},
  ) => {
    setPending(true);
    const result = await runAtomCommand(appAtomRegistry, portlerEnvironment.run, {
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
    alert(mNow(PORTLER_FAILURE_TITLES[action]), errorDisplayMessage(error, mNow) ?? String(error));
  };

  /** Portler cannot move a running service to another network, so what runs is started again. */
  const share = async (target: PortlerShareTarget) => {
    const question = portlerShareQuestion(project, target);
    if (question === null) return run("up", { share: target });
    const confirmed = await confirm({
      title: mNow(question.title),
      message: mNow(question.detail),
      confirmText:
        target === "tailscale"
          ? mNow(msg({ context: "verb, share dev services on a network" })`Share`)
          : mNow(msg("Stop sharing")),
    });
    if (confirmed) await run("share", { share: target });
  };

  /** A shared service opens in the browser; one on the machine's localhost through its tunnel. */
  const open = (url: string) => {
    const loopback = loopbackUrlForDevice(url);
    if (loopback === null) openUrl(url);
    else openLocalPreview(navigation, { environmentId }, loopback);
  };

  const projectActions: Action[] = [];
  if (up.length < project.services.length || project.services.length === 0) {
    projectActions.push({
      id: "start",
      title: m(msg("Start all")),
      systemImage: "play.fill",
      run: () => void run("up"),
    });
  }
  if (up.length > 0) {
    projectActions.push(
      {
        id: "restart",
        title: m(msg("Restart all")),
        systemImage: "arrow.clockwise",
        run: () => void run("restart"),
      },
      {
        id: "stop",
        title: m(msg("Stop all")),
        systemImage: "stop.fill",
        run: () => void run("down"),
      },
    );
  }
  projectActions.push(
    shared
      ? {
          id: "unshare",
          title: m(msg("Stop sharing")),
          systemImage: "lock",
          run: () => void share("none"),
        }
      : {
          id: "share",
          title:
            up.length > 0 ? m(msg("Share on Tailscale")) : m(msg("Start and share on Tailscale")),
          systemImage: "globe",
          run: () => void share("tailscale"),
        },
  );

  const serviceActions = (service: PortlerService): Action[] => {
    const { name, url } = service;
    const running = isPortlerServiceUp(service);
    const actions: Action[] = [];
    if (running && url !== null) {
      actions.push({
        id: "copy",
        title: m(msg("Copy link")),
        systemImage: "doc.on.doc",
        run: () => copyText(url),
      });
    }
    if (canReadLogs) {
      actions.push({
        id: "logs",
        title: m(msg("Show logs")),
        systemImage: "text.alignleft",
        run: () =>
          navigation.push("ServiceLogs", { environmentId, dir: project.dir, service: name }),
      });
    }
    if (!canRun || busy) return actions;
    if (running) {
      actions.push(
        {
          id: "restart",
          title: m(msg({ context: "verb, restart one dev service" })`Restart`),
          systemImage: "arrow.clockwise",
          run: () => void run("restart", { services: [name] }),
        },
        {
          id: "stop",
          title: m(msg({ context: "verb, stop one dev service" })`Stop`),
          systemImage: "stop.fill",
          run: () => void run("down", { services: [name] }),
        },
      );
    } else {
      actions.push({
        id: "start",
        title: m(msg({ context: "verb, start one dev service" })`Start`),
        systemImage: "play.fill",
        run: () => void run("up", { services: [name] }),
      });
    }
    return actions;
  };

  return (
    <GroupedSection {...(project.configError === null ? {} : { footer: project.configError })}>
      <GroupedRow
        title={project.name}
        subtitle={project.checkoutName ?? project.dir}
        accessory={
          busy ? (
            <ActivityIndicator />
          ) : canRun ? (
            <MoreMenu
              label={m(msg`Actions for ${{ project: project.name }}`)}
              actions={projectActions}
            />
          ) : undefined
        }
      />
      {project.services.map((service) => {
        const { url } = service;
        const running = isPortlerServiceUp(service);
        const actions = serviceActions(service);
        const subtitle = [
          service.status === "running" ? null : m(PORTLER_STATUS_LABELS[service.status]),
          running ? portlerServiceAddress(service) : null,
          running && service.share !== null
            ? service.share === "tailscale"
              ? "Tailscale"
              : m(msg({ context: "a dev server other devices can open" })`Shared`)
            : null,
        ]
          .filter(Boolean)
          .join(" · ");
        return (
          <ServiceRow
            key={service.name}
            name={service.name}
            subtitle={subtitle}
            dotColor={statusColor(theme, service.status)}
            {...(running && url !== null ? { onPress: () => open(url) } : {})}
            menu={
              actions.length === 0 ? null : (
                <MoreMenu
                  label={m(msg`Actions for ${{ service: service.name }}`)}
                  actions={actions}
                />
              )
            }
          />
        );
      })}
    </GroupedSection>
  );
}
