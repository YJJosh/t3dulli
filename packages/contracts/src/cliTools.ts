import * as Schema from "effect/Schema";

/** Command-line tools T3 Code works with and can install and update on a machine. */
export const CliToolId = Schema.Literals(["workler", "portler"]);
export type CliToolId = typeof CliToolId.Type;

export const CliToolStatus = Schema.Struct({
  id: CliToolId,
  /** Null when the tool is not installed. */
  version: Schema.NullOr(Schema.String),
  /** Null when the newest release could not be looked up. */
  latestVersion: Schema.NullOr(Schema.String),
  updateAvailable: Schema.Boolean,
  path: Schema.NullOr(Schema.String),
  /** `unsupported`: no build for this machine. `managed-elsewhere`: a project, npx or source copy. */
  change: Schema.Literals(["install", "update", "unsupported", "managed-elsewhere"]),
});
export type CliToolStatus = typeof CliToolStatus.Type;

export const CliToolsListInput = Schema.Struct({
  /** Look the newest releases up again instead of using the last answer. */
  refresh: Schema.optionalKey(Schema.Boolean),
});
export type CliToolsListInput = typeof CliToolsListInput.Type;

export const CliToolsListResult = Schema.Struct({ tools: Schema.Array(CliToolStatus) });
export type CliToolsListResult = typeof CliToolsListResult.Type;

export const CliToolUpdateInput = Schema.Struct({ tool: CliToolId });
export type CliToolUpdateInput = typeof CliToolUpdateInput.Type;

export class CliToolUpdateError extends Schema.TaggedError<CliToolUpdateError>()(
  "CliToolUpdateError",
  {
    tool: CliToolId,
    reason: Schema.Literals(["unsupported", "managed-elsewhere", "command-failed", "unchanged"]),
    /** The end of the updater's own output: an admin policy or a folder it may not write to. */
    diagnostics: Schema.optionalKey(Schema.String),
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {
  override get message() {
    switch (this.reason) {
      case "unsupported":
        return `There is no ${this.tool} build for this machine.`;
      case "managed-elsewhere":
        return `This copy of ${this.tool} belongs to a project or a source checkout, so it is updated there.`;
      case "unchanged":
        return `The update finished, but this machine still runs the old ${this.tool}.`;
      case "command-failed":
        return this.diagnostics
          ? `Could not update ${this.tool}: ${this.diagnostics}`
          : `Could not update ${this.tool}.`;
    }
  }
}
