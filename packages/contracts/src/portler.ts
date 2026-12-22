import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";

export const PortlerServiceStatus = Schema.Literals([
  "running",
  "starting",
  "stopped",
  "dead",
  "unknown",
]);
export type PortlerServiceStatus = typeof PortlerServiceStatus.Type;

export const PortlerService = Schema.Struct({
  name: Schema.String,
  status: PortlerServiceStatus,
  port: Schema.NullOr(Schema.Int),
  /** The address Portler prints for it. For a shared service, one other devices can open. */
  url: Schema.NullOr(Schema.String),
  /** The network it was shared on (`tailscale`, an address), or null when only this machine reaches it. */
  share: Schema.NullOr(Schema.String),
});
export type PortlerService = typeof PortlerService.Type;

export const PortlerProject = Schema.Struct({
  /** The folder Portler runs it from. */
  dir: Schema.String,
  name: Schema.String,
  /** The git worktree's or Workler workspace's name, or null for the main checkout. */
  checkoutName: Schema.NullOr(Schema.String),
  /** The same for every checkout of one project. */
  mainDir: Schema.String,
  /** An `up` or `restart` is working on it. */
  starting: Schema.Boolean,
  /** Why its portler.yml could not be read. */
  configError: Schema.NullOr(Schema.String),
  /** The address of its proxy, which serves the whole project. */
  projectUrl: Schema.NullOr(Schema.String),
  /** Empty for a checkout that Portler never started. */
  services: Schema.Array(PortlerService),
});
export type PortlerProject = typeof PortlerProject.Type;

export const PortlerSubscribeInput = Schema.Struct({
  /** Only what runs in this checkout. Without it, every project on the machine. */
  dir: Schema.optionalKey(TrimmedNonEmptyString),
});
export type PortlerSubscribeInput = typeof PortlerSubscribeInput.Type;

export const PortlerSnapshot = Schema.Struct({
  installed: Schema.Boolean,
  projects: Schema.Array(PortlerProject),
});
export type PortlerSnapshot = typeof PortlerSnapshot.Type;

export const PortlerShareTarget = Schema.Literals(["none", "tailscale"]);
export type PortlerShareTarget = typeof PortlerShareTarget.Type;

/** Never read as an option or as `up`'s docker and k8s modes. */
const PortlerServiceName = TrimmedNonEmptyString.check(
  Schema.isPattern(/^(?!-)(?!(?:docker|k8s)$)/),
);

export const PortlerRunInput = Schema.Struct({
  dir: TrimmedNonEmptyString,
  /** `share` stops what runs and starts it again on the other network, because Portler cannot switch live. */
  action: Schema.Literals(["up", "down", "restart", "share"]),
  /** Empty: every service. `share` always moves all of them. */
  services: Schema.Array(PortlerServiceName),
  share: Schema.optionalKey(PortlerShareTarget),
});
export type PortlerRunInput = typeof PortlerRunInput.Type;

export const PortlerLogsInput = Schema.Struct({
  dir: TrimmedNonEmptyString,
  service: PortlerServiceName,
});
export type PortlerLogsInput = typeof PortlerLogsInput.Type;

export const PortlerLogsResult = Schema.Struct({ text: Schema.String });
export type PortlerLogsResult = typeof PortlerLogsResult.Type;

export class PortlerError extends Schema.TaggedError<PortlerError>()("PortlerError", {
  reason: Schema.Literals([
    "not-installed",
    "busy",
    "nothing-running",
    "production",
    "mixed-volume-sets",
    "command-failed",
  ]),
  /** The end of Portler's own error, which says what to fix in the project. */
  diagnostics: Schema.optionalKey(Schema.String),
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  override get message() {
    switch (this.reason) {
      case "not-installed":
        return "Portler is not installed on this machine.";
      case "busy":
        return "Portler is already starting or stopping this project.";
      case "nothing-running":
        return "Nothing runs in this project.";
      case "production":
        return "Services started with --prod cannot be shared.";
      case "mixed-volume-sets":
        return "The running services use different volume sets. Stop them and start them from a terminal.";
      case "command-failed":
        return this.diagnostics ?? "Portler stopped with an error.";
    }
  }
}
