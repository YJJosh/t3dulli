import { groupPortlerProjects } from "@t3tools/client-runtime/state/portler";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { PortlerProject } from "@t3tools/contracts/portler";
import { Link } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import { ChevronRightIcon, ServerIcon } from "lucide-react";
import type { ReactNode } from "react";

import { isElectron } from "../../env";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { useEnvironments } from "../../state/environments";
import { portlerEnvironment } from "../../state/portler";
import { useEnvironmentQuery } from "../../state/query";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { SidebarInset } from "../ui/sidebar";
import { PortlerProjectMenu, PortlerServiceRow } from "./PortlerServices";
import { usePortlerProject } from "./usePortlerProject";

/** What Portler runs on every connected machine. */
export function ServicesPage() {
  const gt = useGT();
  const { environments } = useEnvironments();
  const machines = environments.filter(
    (environment) =>
      environment.connection.phase === "connected" &&
      environment.serverConfig?.environment.capabilities.portler === true,
  );
  return (
    <SidebarInset
      {...workspaceAreaProps("services", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="border-b">
          <WorkspaceBreadcrumb ariaLabel={gt`Services breadcrumb`} className="flex-1">
            <WorkspaceBreadcrumbItem current>
              <h1 className="truncate">
                <T context="page listing the dev services on every machine">Services</T>
              </h1>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
        </WorkspacePageHeader>
        {machines.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <ServerIcon />
              </EmptyMedia>
              <EmptyTitle>
                <T>No machine connected</T>
              </EmptyTitle>
              <EmptyDescription>
                <T>Connect a machine to see the services that Portler runs on it.</T>
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto">
            <WorkspacePageContainer width="wide">
              {machines.map((machine) => (
                <MachineServices
                  key={machine.environmentId}
                  environmentId={machine.environmentId}
                  label={machine.label}
                />
              ))}
            </WorkspacePageContainer>
          </div>
        )}
      </div>
    </SidebarInset>
  );
}

function MachineServices({
  environmentId,
  label,
}: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}) {
  const snapshot = useEnvironmentQuery(portlerEnvironment.snapshot({ environmentId, input: {} }));
  const { active, stopped } = groupPortlerProjects(snapshot.data?.projects ?? []);
  const headingId = `services-${environmentId}`;
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <h2 id={headingId} className="text-sm font-semibold">
        {label}
      </h2>
      {snapshot.data === null ? (
        <Note>{snapshot.error ?? <T>Looking for services…</T>}</Note>
      ) : !snapshot.data.installed ? (
        <Note>
          <T>
            Portler is not installed here. Install it in{" "}
            <Link to="/settings/maintenance" className="underline underline-offset-2">
              Settings → Maintenance
            </Link>
            .
          </T>
        </Note>
      ) : active.length === 0 ? (
        <Note>
          <T>Nothing runs right now.</T>
        </Note>
      ) : (
        <ProjectGrid environmentId={environmentId} projects={active} />
      )}
      {stopped.length > 0 ? (
        <Collapsible>
          <CollapsibleTrigger className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground data-panel-open:[&_svg]:rotate-90">
            <ChevronRightIcon aria-hidden className="size-3.5 transition-transform" />
            <T>
              Stopped (<Var>{stopped.length}</Var>)
            </T>
          </CollapsibleTrigger>
          <CollapsiblePanel>
            <div className="pt-3">
              <ProjectGrid environmentId={environmentId} projects={stopped} />
            </div>
          </CollapsiblePanel>
        </Collapsible>
      ) : null}
    </section>
  );
}

function Note({ children }: { readonly children: ReactNode }) {
  return <p className="text-sm text-muted-foreground">{children}</p>;
}

function ProjectGrid({
  environmentId,
  projects,
}: {
  readonly environmentId: EnvironmentId;
  readonly projects: ReadonlyArray<PortlerProject>;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {projects.map((project) => (
        <ProjectCard key={project.dir} environmentId={environmentId} project={project} />
      ))}
    </div>
  );
}

function ProjectCard({
  environmentId,
  project,
}: {
  readonly environmentId: EnvironmentId;
  readonly project: PortlerProject;
}) {
  const controls = usePortlerProject(environmentId, project);
  return (
    <article className="flex min-w-0 flex-col gap-1 rounded-xl border bg-card p-2">
      <header className="flex min-w-0 items-start gap-2 ps-2.5 pe-1 pt-1">
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-medium">{project.name}</h3>
          <p className="truncate text-xs text-muted-foreground">
            {project.checkoutName ?? project.dir}
          </p>
        </div>
        <PortlerProjectMenu controls={controls} />
      </header>
      {project.configError !== null ? (
        <p className="px-2.5 text-xs wrap-anywhere text-destructive">{project.configError}</p>
      ) : null}
      <ul className="m-0 list-none p-0">
        {project.services.map((service) => (
          <PortlerServiceRow key={service.name} controls={controls} service={service} />
        ))}
      </ul>
    </article>
  );
}
