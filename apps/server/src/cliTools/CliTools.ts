import {
  CliToolId,
  type CliToolStatus,
  CliToolUpdateError,
  type CliToolsListInput,
  type CliToolUpdateInput,
} from "@t3tools/contracts/cliTools";
import {
  normalizeCommandPath,
  npmGlobalPrefixFromCommandPath,
} from "@t3tools/provider-core/server/maintenanceResolver";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { compareSemverVersions } from "@t3tools/shared/semver";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { addCliToolFolderToPath } from "../os-jank.ts";
import * as ProcessRunner from "../processRunner.ts";
import { withMachineLock } from "../provider/providerMaintenanceCommandCoordinator.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { locateCliTool } from "./locateCliTool.ts";

const TOOLS = CliToolId.literals;
const REPOSITORIES: Record<CliToolId, string> = {
  workler: "https://github.com/YJJosh/Workler",
  portler: "https://github.com/YJJosh/Portler",
};
const LATEST_VERSION_TTL = Duration.toMillis("1 hour");
// Offline, or behind a policy that hides the latest version, each check waits for its timeouts.
const FAILED_CHECK_TTL = Duration.toMillis("5 minutes");
const REFRESH_TTL = Duration.toMillis("10 seconds");
// Killing an installer halfway leaves a broken tool, so this only ends one that hangs.
const INSTALL_TIMEOUT = "1 hour";
const DIAGNOSTICS_MAX_LENGTH = 1_000;

/** Who replaces the files of an install, as both tools name it in `update --check --json`. */
const Install = Schema.Literals([
  "binary",
  "npm",
  "pnpm",
  "yarn",
  "bun",
  "project",
  "npx",
  "source",
]);
type Install = typeof Install.Type;

const decodeCheck = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Struct({ latest: Schema.String, install: Install })),
);
const NpmLatest = Schema.Struct({ version: Schema.String });

const PACKAGE_MANAGER_ARGS = {
  npm: ["install", "-g"],
  pnpm: ["add", "-g"],
  yarn: ["global", "add"],
  bun: ["add", "-g"],
} as const;

/** The install kind of a tool from before `update --check --json`, from where its real file is. */
function installFromRealPath(realPath: string): Install {
  const parts = realPath.split(/[\\/]/).map((part) => part.toLowerCase());
  const modules = parts.indexOf("node_modules");
  if (modules < 0) return parts.includes("dist") ? "source" : "binary";
  if (parts.includes("_npx")) return "npx";
  if (parts.includes(".bun")) return "bun";
  if (parts.includes("pnpm")) return "pnpm";
  if (parts.includes("yarn")) return "yarn";
  // npm's global folder is <prefix>/lib/node_modules, or <prefix>\node_modules on Windows.
  return parts[modules - 1] === "lib" || parts.includes("npm") || parts.includes("nodejs")
    ? "npm"
    : "project";
}

export class CliTools extends Context.Service<
  CliTools,
  {
    readonly list: (input: CliToolsListInput) => Effect.Effect<ReadonlyArray<CliToolStatus>>;
    /**
     * Installs a missing tool, or updates an installed one the way it was installed. `canStart` is
     * asked last, since waiting for another update and for the latest version takes a while.
     */
    readonly update: (
      input: CliToolUpdateInput,
      canStart?: Effect.Effect<boolean>,
    ) => Effect.Effect<CliToolStatus, CliToolUpdateError>;
  }
>()("t3/cliTools/CliTools") {}

const make = Effect.gen(function* () {
  const services = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const serviceScope = yield* Effect.scope;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const http = yield* HttpClient.HttpClient;
  const runner = yield* ProcessRunner.ProcessRunner;
  const settings = yield* ServerSettingsService;
  const platform = yield* HostProcess.Platform;
  const environment = yield* HostProcess.Environment;

  interface Known {
    readonly version: string;
    readonly install: Install;
    readonly latest: string | null;
    readonly selfUpdates: boolean;
    readonly checkedAt: number;
  }
  const known = new Map<CliToolId, Known>();

  const run = (input: ProcessRunner.ProcessRunInput) =>
    runner.run({
      outputMode: "truncate",
      ...input,
      env: { ...environment, NO_COLOR: "1", ...input.env },
    });

  const readVersion = Effect.fn("CliTools.readVersion")(
    function* (command: string) {
      const result = yield* run({ command, args: ["--version"], timeout: "10 seconds" });
      const version = result.stdout.trim();
      return result.code === 0 && /^\d+\.\d+\.\d+/.test(version) ? version : null;
    },
    Effect.orElseSucceed(() => null),
  );

  const latestOnNpm = Effect.fn("CliTools.latestOnNpm")(
    function* (tool: CliToolId) {
      const response = yield* http.get(`https://registry.npmjs.org/${tool}/latest`);
      return (yield* HttpClientResponse.schemaBodyJson(NpmLatest)(response)).version;
    },
    Effect.timeout("15 seconds"),
    Effect.orElseSucceed(() => null),
  );

  const check = Effect.fn("CliTools.check")(function* (
    tool: CliToolId,
    command: string,
    version: string,
  ) {
    // The tool knows its own proxies, mirrors, registry and policy.
    const own = yield* run({
      command,
      args: ["update", "--check", "--json"],
      timeout: "20 seconds",
    }).pipe(
      Effect.flatMap((result) => decodeCheck(result.stdout)),
      Effect.option,
    );
    const now = yield* Clock.currentTimeMillis;
    if (own._tag === "Some") {
      return { version, ...own.value, selfUpdates: true, checkedAt: now } satisfies Known;
    }
    // Workler 0.6 and older have no `update`; Portler has had it since before T3 looked for it.
    const realPath = yield* fileSystem.realPath(command).pipe(Effect.orElseSucceed(() => command));
    return {
      version,
      install: installFromRealPath(realPath),
      latest: yield* latestOnNpm(tool),
      selfUpdates: tool === "portler",
      checkedAt: now,
    } satisfies Known;
  });

  const inspect = Effect.fn("CliTools.inspect")(function* (tool: CliToolId, refresh: boolean) {
    const command = yield* locateCliTool(tool).pipe(Effect.provide(services));
    const version = command === null ? null : yield* readVersion(command);
    if (command === null || version === null) {
      known.delete(tool);
      return { command: null, details: null };
    }
    const cached = known.get(tool);
    const ttl = refresh
      ? REFRESH_TTL
      : cached?.latest === null
        ? FAILED_CHECK_TTL
        : LATEST_VERSION_TTL;
    if (cached?.version === version && (yield* Clock.currentTimeMillis) - cached.checkedAt < ttl) {
      return { command, details: cached };
    }
    const checksForUpdates = yield* settings.getSettings.pipe(
      Effect.map((current) => current.enableProviderUpdateChecks),
      Effect.orElseSucceed(() => true),
    );
    if (!checksForUpdates && !refresh) return { command, details: { version } };
    const details = yield* check(tool, command, version);
    known.set(tool, details);
    return { command, details };
  });

  const toStatus = (
    tool: CliToolId,
    { command, details }: Effect.Success<ReturnType<typeof inspect>>,
  ): CliToolStatus => {
    if (details === null) {
      return {
        id: tool,
        version: null,
        latestVersion: null,
        updateAvailable: false,
        path: null,
        // Portler has no Windows build.
        change: tool === "portler" && platform === "win32" ? "unsupported" : "install",
      };
    }
    const latest = "latest" in details ? details.latest : null;
    const install = "install" in details ? details.install : null;
    return {
      id: tool,
      version: details.version,
      latestVersion: latest,
      updateAvailable: latest !== null && compareSemverVersions(latest, details.version) > 0,
      path: command,
      change:
        install === "project" || install === "npx" || install === "source"
          ? "managed-elsewhere"
          : "update",
    };
  };

  const list: CliTools["Service"]["list"] = Effect.fn("CliTools.list")((input) =>
    Effect.forEach(
      TOOLS,
      (tool) =>
        inspect(tool, input.refresh === true).pipe(Effect.map((found) => toStatus(tool, found))),
      { concurrency: "unbounded" },
    ),
  );

  const failed = (tool: CliToolId, output?: ProcessRunner.ProcessRunOutput, cause?: unknown) => {
    const diagnostics = (output?.stderr.trim() || output?.stdout.trim() || "").slice(
      -DIAGNOSTICS_MAX_LENGTH,
    );
    return new CliToolUpdateError({
      tool,
      reason: "command-failed",
      ...(diagnostics ? { diagnostics } : {}),
      ...(cause === undefined ? {} : { cause }),
    });
  };

  const runInstaller = Effect.fn("CliTools.runInstaller")(function* (
    tool: CliToolId,
    folder: string | null,
  ) {
    const url = `${REPOSITORIES[tool]}/releases/latest/download`;
    const env = folder === null ? {} : { [`${tool.toUpperCase()}_INSTALL_DIR`]: folder };
    if (platform === "win32") {
      return yield* run({
        command: "powershell.exe",
        args: [
          "-NoProfile",
          "-NonInteractive",
          "-ExecutionPolicy",
          "Bypass",
          "-Command",
          // Older Windows PowerShell offers GitHub only TLS 1.0 by itself.
          `$ErrorActionPreference = 'Stop'; [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor 3072; irm ${url}/install.ps1 | iex`,
        ],
        env,
        timeout: INSTALL_TIMEOUT,
      }).pipe(Effect.mapError((cause) => failed(tool, undefined, cause)));
    }
    const text = yield* http.get(`${url}/install.sh`).pipe(
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.flatMap((response) => response.text),
      Effect.timeout("30 seconds"),
      Effect.mapError((cause) => failed(tool, undefined, cause)),
    );
    return yield* run({
      command: "sh",
      args: ["-s"],
      stdin: text,
      timeout: INSTALL_TIMEOUT,
      env,
    }).pipe(Effect.mapError((cause) => failed(tool, undefined, cause)));
  });

  const npmPrefix = Effect.fn("CliTools.npmPrefix")(function* (tool: CliToolId, command: string) {
    const real = yield* fileSystem.realPath(command).pipe(Effect.orElseSucceed(() => command));
    return npmGlobalPrefixFromCommandPath(real, tool);
  });

  const updateLocked = Effect.fn("CliTools.update")(function* (
    tool: CliToolId,
    canStart: Effect.Effect<boolean>,
  ) {
    const before = yield* inspect(tool, true);
    const status = toStatus(tool, before);
    if (status.change === "unsupported" || status.change === "managed-elsewhere") {
      return yield* new CliToolUpdateError({ tool, reason: status.change });
    }
    // Another server on this machine may have updated it while this one waited.
    const isCurrent = status.latestVersion !== null && !status.updateAvailable;
    if (isCurrent) return status;
    const { command, details } = before;
    const install = details !== null && "install" in details ? details.install : null;
    const manager =
      install !== null && install in PACKAGE_MANAGER_ARGS
        ? (install as keyof typeof PACKAGE_MANAGER_ARGS)
        : null;
    const prefix = command === null || manager !== "npm" ? null : yield* npmPrefix(tool, command);
    const start =
      command === null
        ? runInstaller(tool, null)
        : manager !== null
          ? run({
              command: manager,
              args: [
                ...PACKAGE_MANAGER_ARGS[manager],
                // npm's own setting may name another folder than the one this copy is in.
                ...(prefix === null ? [] : ["--prefix", prefix]),
                `${tool}@latest`,
              ],
              // The package manager beside this copy is the one that owns it (nvm has several).
              env:
                platform === "win32"
                  ? {}
                  : { PATH: `${path.dirname(command)}:${environment.PATH ?? ""}` },
              timeout: INSTALL_TIMEOUT,
            }).pipe(Effect.mapError((cause) => failed(tool, undefined, cause)))
          : details !== null && "selfUpdates" in details && !details.selfUpdates
            ? runInstaller(tool, path.dirname(command))
            : run({ command, args: ["update"], timeout: INSTALL_TIMEOUT }).pipe(
                Effect.mapError((cause) => failed(tool, undefined, cause)),
              );
    const startIfAllowed = Effect.flatMap(canStart, (allowed) =>
      allowed ? start : Effect.succeed(null),
    );
    const result = yield* manager === null || command === null
      ? startIfAllowed
      : withMachineLock(
          // As providers name it, so two installs never share a folder.
          manager === "npm"
            ? `npm-global:${normalizeCommandPath(prefix ?? path.dirname(command))}`
            : `${manager}-global`,
          startIfAllowed,
        );
    if (result === null) return status;
    if (result.code !== 0) return yield* failed(tool, result);
    if (command === null) yield* addCliToolFolderToPath().pipe(Effect.provide(services));
    const after = toStatus(tool, yield* inspect(tool, true));
    if (after.version === null || (status.updateAvailable && after.version === status.version)) {
      return yield* new CliToolUpdateError({ tool, reason: "unchanged" });
    }
    return after;
  });
  const update: CliTools["Service"]["update"] = ({ tool }, canStart = Effect.succeed(true)) =>
    withMachineLock(`cli-tool:${tool}`, updateLocked(tool, canStart)).pipe(
      // A client that disconnects interrupts its request, which would kill the installer halfway.
      Effect.forkIn(serviceScope),
      Effect.flatMap(Fiber.join),
    );

  return CliTools.of({ list, update });
});

export const layer = Layer.effect(CliTools, make).pipe(Layer.provide(ProcessRunner.layer));
