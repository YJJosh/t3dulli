import { type IsolatedCheckoutKind } from "@t3tools/contracts/environment";
import { resolveIsolatedCheckouts, type ServerSettings } from "@t3tools/contracts/settings";
import * as Result from "effect/Result";

/** The kind a new isolated checkout gets: the requested one, else the default. Fails when Settings turned it off. */
export function chooseIsolatedCheckoutKind(
  settings: Pick<ServerSettings, "isolatedCheckouts" | "useWorklerForNewWorkspaces">,
  requested: IsolatedCheckoutKind | undefined,
): Result.Result<IsolatedCheckoutKind, string> {
  const choice = resolveIsolatedCheckouts(settings);
  const kind = requested ?? choice.defaultKind;
  if (choice.offered.includes(kind)) return Result.succeed(kind);
  return Result.fail(
    kind === "workspace"
      ? "New workspaces are turned off in Settings; use a worktree."
      : "New worktrees are turned off in Settings; use a workspace.",
  );
}
