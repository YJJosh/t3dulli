import type { CliToolId } from "@t3tools/contracts/cliTools";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveCommandPath } from "@t3tools/shared/shell";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

/**
 * The tool an agent's shell would run, or the one its installer just made: the installer's folder
 * joins PATH only in shells opened later, not in this server.
 */
export const locateCliTool = Effect.fn("cliTools.locate")(function* (tool: CliToolId) {
  const onPath = yield* resolveCommandPath(tool).pipe(Effect.orElseSucceed(() => null));
  if (onPath !== null) return onPath;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const env = yield* HostProcess.Environment;
  const installed = (yield* HostProcess.isWindows)
    ? env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, "Programs", tool, `${tool}.exe`)
    : path.join(yield* HostProcess.HomeDirectory, ".local", "bin", tool);
  if (!installed) return null;
  return (yield* fileSystem.exists(installed).pipe(Effect.orElseSucceed(() => false)))
    ? installed
    : null;
});
