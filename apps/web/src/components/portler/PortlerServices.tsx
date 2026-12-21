import { isPortlerServiceUp, portlerShare } from "@t3tools/client-runtime/state/portler";
import type { PortlerService, PortlerServiceStatus } from "@t3tools/contracts";
import { msg, T, useGT, useMessages } from "gt-react";
import {
  CopyIcon,
  ExternalLinkIcon,
  Globe2Icon,
  GlobeLockIcon,
  MoreHorizontalIcon,
  PlayIcon,
  QrCodeIcon,
  RotateCwIcon,
  ScrollTextIcon,
  SquareIcon,
} from "lucide-react";
import { type MouseEvent, type ReactNode, useState } from "react";

import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { cn } from "../../lib/utils";
import { ConnectionStatusDot } from "../ConnectionStatusDot";
import { ThreadDetailsControl } from "../chat/ThreadDetailsControl";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { Spinner } from "../ui/spinner";
import { PortlerLogsDialog, PortlerQrDialog } from "./PortlerDialogs";
import type { PortlerProjectControls } from "./usePortlerProject";

const STATUS_LABELS: Record<PortlerServiceStatus, string> = {
  running: msg("Running"),
  starting: msg("Starting…"),
  stopped: msg("Stopped"),
  dead: msg("Crashed"),
  unknown: msg("Unknown"),
};

const STATUS_DOTS: Record<PortlerServiceStatus, string> = {
  running: "bg-success",
  starting: "bg-warning",
  stopped: "bg-muted-foreground/40",
  dead: "bg-destructive",
  unknown: "bg-warning",
};

function MoreButton({ label, disabled }: { readonly label: string; readonly disabled?: boolean }) {
  return (
    <MenuTrigger
      render={
        <ThreadDetailsControl
          size="icon-xs"
          variant="ghost"
          part="icon"
          aria-label={label}
          disabled={disabled}
        />
      }
    >
      <MoreHorizontalIcon className="size-3.5" />
    </MenuTrigger>
  );
}

/** Start, stop and share a whole project. */
export function PortlerProjectMenu({
  controls,
  children,
}: {
  readonly controls: PortlerProjectControls;
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const { project, run, share } = controls;
  const up = project.services.filter(isPortlerServiceUp);
  const shared = portlerShare(project) !== null;
  if (!controls.canRun && children === undefined) return null;
  if (controls.busy) {
    return (
      <span className="flex size-6 items-center justify-center">
        <Spinner size="xs" aria-label={gt`Portler is working`} />
      </span>
    );
  }
  return (
    <Menu>
      <MoreButton label={gt`Actions for ${{ project: project.name }}`} />
      <MenuPopup align="end">
        {controls.canRun ? (
          <>
            {up.length < project.services.length || project.services.length === 0 ? (
              <MenuItem onClick={() => void run("up", shared ? { share: "tailscale" } : undefined)}>
                <PlayIcon />
                <T>Start all</T>
              </MenuItem>
            ) : null}
            {up.length > 0 ? (
              <>
                <MenuItem onClick={() => void run("restart")}>
                  <RotateCwIcon />
                  <T>Restart all</T>
                </MenuItem>
                <MenuItem onClick={() => void run("down")}>
                  <SquareIcon />
                  <T>Stop all</T>
                </MenuItem>
              </>
            ) : null}
            <MenuSeparator />
            {shared ? (
              <MenuItem onClick={() => void share("none")}>
                <GlobeLockIcon />
                <T>Stop sharing</T>
              </MenuItem>
            ) : (
              <MenuItem onClick={() => void share("tailscale")}>
                <Globe2Icon />
                {up.length > 0 ? <T>Share on Tailscale</T> : <T>Start and share on Tailscale</T>}
              </MenuItem>
            )}
          </>
        ) : null}
        {children}
      </MenuPopup>
    </Menu>
  );
}

const serviceAddress = (service: PortlerService) => {
  if (service.url === null) return service.port === null ? null : `:${service.port}`;
  return service.url.replace(/^https?:\/\//, "").replace(/\/$/, "");
};

export function PortlerServiceRow({
  controls,
  service,
  onOpen,
}: {
  readonly controls: PortlerProjectControls;
  readonly service: PortlerService;
  /** Handles a click on the row, instead of opening the service in the system browser. */
  readonly onOpen?: (service: PortlerService, event: MouseEvent<HTMLElement>) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { copyToClipboard } = useCopyToClipboard();
  const [dialog, setDialog] = useState<"logs" | "qr" | null>(null);
  const { project, run, canRun, environmentId } = controls;
  const up = isPortlerServiceUp(service);
  const { url } = service;
  const address = up ? serviceAddress(service) : null;
  const open = (event: MouseEvent<HTMLElement>) => {
    if (event.button > 1) return;
    if (onOpen === undefined || event.metaKey || event.ctrlKey || event.button === 1) {
      event.preventDefault();
      void controls.openExternally(service);
      return;
    }
    onOpen(service, event);
  };
  return (
    <li className="group relative flex items-center rounded-lg">
      <ThreadDetailsControl
        size="sm"
        variant="ghost"
        part="row"
        multiline
        disabled={!up || url === null}
        onClick={open}
        onAuxClick={open}
      >
        <span className="flex size-4 shrink-0 items-center justify-center">
          {service.status === "starting" ? (
            <Spinner aria-hidden size="xs" />
          ) : (
            <ConnectionStatusDot dotClassName={STATUS_DOTS[service.status]} />
          )}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5 pe-7">
          <span
            className={cn(
              "truncate text-sm font-medium leading-4",
              up ? "text-foreground/85" : "text-muted-foreground",
            )}
          >
            {service.name}
          </span>
          <span className="truncate text-2xs font-normal leading-4 text-muted-foreground">
            {[
              service.status === "running" ? null : m(STATUS_LABELS[service.status]),
              address,
              up && service.share !== null
                ? service.share === "tailscale"
                  ? "Tailscale"
                  : gt({ context: "a dev server other devices can open" })`Shared`
                : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </span>
      </ThreadDetailsControl>
      <div className="absolute top-1/2 right-1 flex -translate-y-1/2 items-center">
        <Menu>
          <MoreButton label={gt`Actions for ${{ service: service.name }}`} />
          <MenuPopup align="end">
            {up && url !== null ? (
              <>
                <MenuItem onClick={() => void controls.openExternally(service)}>
                  <ExternalLinkIcon />
                  <T>Open in your browser</T>
                </MenuItem>
                <MenuItem onClick={() => copyToClipboard(url, undefined)}>
                  <CopyIcon />
                  <T>Copy link</T>
                </MenuItem>
                {service.share === null ? null : (
                  <MenuItem onClick={() => setDialog("qr")}>
                    <QrCodeIcon />
                    <T>Show QR code</T>
                  </MenuItem>
                )}
              </>
            ) : null}
            {canRun ? (
              <>
                <MenuItem onClick={() => setDialog("logs")}>
                  <ScrollTextIcon />
                  <T>Show logs</T>
                </MenuItem>
                <MenuSeparator />
                {up ? (
                  <>
                    <MenuItem
                      disabled={controls.busy}
                      onClick={() => void run("restart", { services: [service.name] })}
                    >
                      <RotateCwIcon />
                      <T>Restart</T>
                    </MenuItem>
                    <MenuItem
                      disabled={controls.busy}
                      onClick={() => void run("down", { services: [service.name] })}
                    >
                      <SquareIcon />
                      <T>Stop</T>
                    </MenuItem>
                  </>
                ) : (
                  <MenuItem
                    disabled={controls.busy}
                    onClick={() =>
                      void run("up", {
                        services: [service.name],
                        ...(portlerShare(project) === null ? {} : { share: "tailscale" }),
                      })
                    }
                  >
                    <PlayIcon />
                    <T>Start</T>
                  </MenuItem>
                )}
              </>
            ) : null}
          </MenuPopup>
        </Menu>
      </div>
      {dialog === "logs" ? (
        <PortlerLogsDialog
          environmentId={environmentId}
          dir={project.dir}
          service={service.name}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === "qr" && url !== null ? (
        <PortlerQrDialog service={service.name} url={url} onClose={() => setDialog(null)} />
      ) : null}
    </li>
  );
}
