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
import type {
  EnvironmentId,
  PortlerProject,
  PortlerRunInput,
  PortlerService,
  PortlerServiceStatus,
  PortlerShareTarget,
} from "@t3tools/contracts";
import { msg } from "gt-i18n";
import { useState } from "react";
import { useNavigation } from "nitro-ui-navigation";
import type { StackNavigationProp } from "nitro-ui-navigation";
import { View } from "nitro-ui-renderer";

import { m as mNow, useMessages } from "../../i18n/messages.ts";
import { copyText, openUrl } from "../../platform/native.ts";
import type { DetailRoutes } from "../../routes.ts";
import { portlerEnvironment } from "../../state/portler.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { ActivityIndicator } from "../../ui/ActivityIndicator.tsx";
import { GroupedRow, GroupedSection } from "../../ui/Grouped.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { type MenuItem, MenuOverlay } from "../../ui/MenuButton.tsx";
import { type Theme, useTheme } from "../../ui/theme.ts";
import { alert, confirm } from "../../ui/uikit.ts";
import { loopbackUrlForDevice } from "../browser/browserTabs.ts";
import { openLocalPreview } from "../browser/openLocalPreview.ts";

interface Action {
  readonly id: string;
  readonly title: string;
  readonly systemImage: string;
  readonly run: () => void;
}

const statusColor = (theme: Theme, status: PortlerServiceStatus) =>
  status === "running"
    ? theme.online
    : status === "dead"
      ? theme.danger
      : status === "stopped"
        ? theme.tertiary
        : theme.warning;

function MoreMenu(props: { readonly label: string; readonly actions: ReadonlyArray<Action> }) {
  const theme = useTheme();
  return (
    <View layout={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
      <Icon name="ellipsis" size={18} color={theme.secondary} />
      <MenuOverlay
        accessibilityTitle={props.label}
        items={props.actions.map(({ id, title, systemImage }): MenuItem => ({
          group: "",
          id,
          title,
          systemImage,
          on: false,
        }))}
        onSelect={(id) => props.actions.find((action) => action.id === id)?.run()}
      />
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
      run: () => void run("up", shared ? { share: "tailscale" } : undefined),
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
    if (!canRun) return actions;
    actions.push({
      id: "logs",
      title: m(msg("Show logs")),
      systemImage: "text.alignleft",
      run: () => navigation.push("ServiceLogs", { environmentId, dir: project.dir, service: name }),
    });
    if (busy) return actions;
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
        run: () => void run("up", { services: [name], ...(shared ? { share: "tailscale" } : {}) }),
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
          <GroupedRow
            key={service.name}
            icon="circle.fill"
            iconColor={statusColor(theme, service.status)}
            title={service.name}
            subtitle={subtitle}
            {...(running && url !== null ? { onPress: () => open(url) } : {})}
            accessory={
              actions.length === 0 ? undefined : (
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
