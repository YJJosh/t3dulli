import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { PortlerProject, PortlerService } from "@t3tools/contracts/portler";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { LayoutDashboardIcon, PlayIcon } from "lucide-react";

import { useCheckoutPortlerProjects } from "../../state/portler";
import { previewEnvironment } from "../../state/preview";
import { useAtomCommand } from "../../state/use-atom-command";
import { PortlerProjectMenu, PortlerServiceRow } from "../portler/PortlerServices";
import { usePortlerProject } from "../portler/usePortlerProject";
import { openDiscoveredPort } from "../preview/openDiscoveredPort";
import { MenuItem, MenuSeparator } from "../ui/menu";
import { Spinner } from "../ui/spinner";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { ThreadDetailsControl } from "./ThreadDetailsControl";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import { THREAD_DETAILS_PANEL_ICON_CLASS } from "./threadDetailsPanelStyles";

interface ThreadPortlerPanelProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly cwd: string | null;
}

/** The services in the checkout's portler.yml. Hidden in a checkout without one. */
export function ThreadPortlerPanel({ environmentId, threadId, cwd }: ThreadPortlerPanelProps) {
  const projects = useCheckoutPortlerProjects(environmentId, cwd);
  return projects.map((project) => (
    <ThreadPortlerProject
      key={project.dir}
      environmentId={environmentId}
      threadId={threadId}
      project={project}
      named={projects.length > 1}
    />
  ));
}

function ThreadPortlerProject({
  environmentId,
  threadId,
  project,
  named,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly project: PortlerProject;
  readonly named: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const controls = usePortlerProject(environmentId, project);
  const openPreview = useAtomCommand(previewEnvironment.open, { reportFailure: false });

  const openInPanel = async (service: PortlerService) => {
    const { url } = service;
    if (url === null) return;
    const result = await openDiscoveredPort({
      threadRef: scopeThreadRef(environmentId, threadId),
      port: { url },
      openPreview,
    });
    if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
    const error = squashAtomCommandFailure(result);
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt`Unable to open preview`,
        description: thrownErrorMessage(error, m) ?? String(error),
      }),
    );
  };

  return (
    <ThreadDetailsSection
      headingId={`thread-details-portler-${project.dir}`}
      title={
        named
          ? project.name
          : gt({ context: "thread details section: the project's dev services" })`Services`
      }
      actions={
        <PortlerProjectMenu controls={controls}>
          {controls.canRun ? <MenuSeparator /> : null}
          <MenuItem onClick={() => void navigate({ to: "/services" })}>
            <LayoutDashboardIcon />
            <T>Services on all machines</T>
          </MenuItem>
        </PortlerProjectMenu>
      }
    >
      {project.configError !== null ? (
        <p className="px-2.5 pb-1 text-xs wrap-anywhere text-destructive">{project.configError}</p>
      ) : null}
      {project.services.length > 0 ? (
        <ul className="m-0 list-none p-0">
          {project.services.map((service) => (
            <PortlerServiceRow
              key={service.name}
              controls={controls}
              service={service}
              onOpen={(target) => void openInPanel(target)}
            />
          ))}
        </ul>
      ) : (
        <ThreadDetailsControl
          size="sm"
          variant="ghost"
          part="row"
          disabled={!controls.canRun || controls.busy}
          onClick={() => void controls.run("up")}
        >
          {controls.busy ? (
            <Spinner aria-hidden size="xs" />
          ) : (
            <PlayIcon aria-hidden className={THREAD_DETAILS_PANEL_ICON_CLASS} />
          )}
          {controls.busy ? <T>Starting with Portler…</T> : <T>Start with Portler</T>}
        </ThreadDetailsControl>
      )}
    </ThreadDetailsSection>
  );
}
