import * as NodeUtil from "node:util";

import {
  PortlerError,
  type PortlerLogsInput,
  type PortlerLogsResult,
  type PortlerProject,
  type PortlerRunInput,
  type PortlerServiceStatus,
  PortlerSnapshot,
  type PortlerSubscribeInput,
} from "@t3tools/contracts/portler";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveCommandPath } from "@t3tools/shared/shell";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { locateCliTool } from "../cliTools/locateCliTool.ts";
import * as ProcessRunner from "../processRunner.ts";
import { WORKLER_WORKSPACES_DIRS } from "../worktreesDirectory.ts";

const LOG_TAIL_LINES = 400;
const LOG_MAX_CHARS = 64 * 1024;
const LOG_FAILURES_ALLOWED = 3;
const DIAGNOSTICS_MAX_LENGTH = 1_000;
const POLL_INTERVAL = "2 seconds";
// Portler's records change when it starts or stops something; a service that crashes changes none.
const RECHECK_MS = Duration.toMillis("20 seconds");

const NullableString = Schema.NullOr(Schema.String);
/** What `portler ps --all --json` prints, as far as T3 reads it. */
const PsAll = Schema.Struct({
  projects: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      dir: Schema.String,
      folder: Schema.String,
      checkout: Schema.optionalKey(
        Schema.NullOr(
          Schema.Struct({
            name: NullableString,
            dir: Schema.String,
            project: Schema.String,
            main: Schema.String,
          }),
        ),
      ),
      starting: Schema.optionalKey(Schema.Boolean),
      status: Schema.optionalKey(Schema.String),
      config: Schema.Struct({ error: NullableString }),
      projectUrl: NullableString,
      services: Schema.Array(
        Schema.Struct({
          name: Schema.String,
          status: Schema.String,
          starting: Schema.optionalKey(Schema.Boolean),
          port: Schema.NullOr(Schema.Int),
          url: NullableString,
          share: NullableString,
          runMode: Schema.optionalKey(NullableString),
          prod: Schema.Boolean,
          setup: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
          volumeSet: NullableString,
          image: NullableString,
          earlierRun: Schema.optionalKey(Schema.Boolean),
        }),
      ),
    }),
  ),
});
type PsProject = (typeof PsAll.Type)["projects"][number];
type PsService = PsProject["services"][number];

const decodePsAll = Schema.decodeEffect(Schema.fromJsonString(PsAll));
const sameSnapshot = Schema.toEquivalence(PortlerSnapshot);

const isLive = (service: PsService) => service.status === "running" || service.status === "unknown";
const isProvenActive = (project: PsProject) =>
  project.starting === true ||
  project.services.some((service) => service.starting === true || service.status === "running");
const isActive = (project: PsProject) =>
  isProvenActive(project) ||
  // Also when no service says so: Portler could not read what it recorded.
  project.status === "unknown" ||
  project.services.some(isLive);

/** Plain `down` leaves what runs in a cluster; `down k8s` stops the rest too. */
const downArgs = (services: ReadonlyArray<PsService>) =>
  services.some(({ status, runMode }) => status === "running" && runMode === "k8s")
    ? ["down", "k8s"]
    : ["down"];

function serviceStatus(service: PsService): PortlerServiceStatus {
  if (service.starting === true) return "starting";
  return service.status === "running" || service.status === "stopped" || service.status === "dead"
    ? service.status
    : "unknown";
}

function toProject(project: PsProject): PortlerProject {
  return {
    dir: project.dir,
    name: project.checkout?.project ?? project.name,
    checkoutName: project.checkout?.name ?? null,
    mainDir: project.checkout?.main ?? project.dir,
    starting: project.starting === true,
    configError: project.config.error,
    projectUrl: project.projectUrl,
    services: project.services
      .filter((service) => service.earlierRun !== true)
      .map((service) => ({
        name: service.name,
        status: serviceStatus(service),
        port: service.port,
        url: service.url,
        share: service.share,
      })),
  };
}

/**
 * The `up` that starts the same services the same way on another network. Portler only replays a
 * launch for `restart`, which keeps the network.
 */
export function shareCommand(
  running: ReadonlyArray<PsService>,
  share: string | null,
): Result.Result<ReadonlyArray<string>, PortlerError> {
  if (running.length === 0) return Result.fail(new PortlerError({ reason: "nothing-running" }));
  if (running.some((service) => service.prod))
    return Result.fail(new PortlerError({ reason: "production" }));
  const volumeSets = new Set(running.flatMap(({ volumeSet }) => volumeSet ?? []));
  if (volumeSets.size > 1) return Result.fail(new PortlerError({ reason: "mixed-volume-sets" }));
  const modes = new Set(running.map((service) => service.runMode));
  const mode = modes.size === 1 ? [...modes][0] : null;
  return Result.succeed([
    "up",
    ...(mode === "docker" || mode === "k8s" ? [mode] : []),
    "-d",
    "--share",
    share ?? "none",
    ...(mode === "k8s" ? [] : [...volumeSets].flatMap((set) => ["--volume-set", set])),
    ...(mode !== "k8s" && running.some((service) => service.setup === false) ? ["--no-setup"] : []),
    ...running.flatMap(({ name, image }) =>
      image === null ? [] : ["--image", `${name}=${image}`],
    ),
    ...running.map((service) => service.name),
  ]);
}

// As a terminal T3 opens: the app's own variables would reach the user's dev servers.
function commandEnvironment(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return {
    ...environment,
    // Undefined, not left out: the runner adds this process's own variables below these.
    ...Object.fromEntries(
      Object.keys(environment)
        .filter(
          (name) =>
            /^(T3CODE_|VITE_|ELECTRON_)/i.test(name) || ["PORT", "NODE_OPTIONS"].includes(name),
        )
        .map((name) => [name, undefined]),
    ),
    NO_COLOR: "1",
    PORTLER_NO_UPDATE_CHECK: "1",
  };
}

export class Portler extends Context.Service<
  Portler,
  {
    /** The projects now, then again whenever something about them changes. */
    readonly changes: (input: PortlerSubscribeInput) => Stream.Stream<PortlerSnapshot>;
    /** Finishes once Portler does, even when the caller stops waiting. */
    readonly run: (input: PortlerRunInput) => Effect.Effect<void, PortlerError>;
    /** The end of a service's output, then again whenever it changes. */
    readonly logs: (input: PortlerLogsInput) => Stream.Stream<PortlerLogsResult, PortlerError>;
    /** Whether a project in this checkout runs or starts something, or may: Portler cannot tell. */
    readonly runsIn: (checkout: string) => Effect.Effect<boolean>;
    /**
     * Stops what runs in a checkout about to be deleted; Portler cannot once its folder is gone.
     * Fails when something may still run there. A list Portler cannot read does not: that would
     * keep every checkout of the machine.
     */
    readonly stopIn: (checkout: string) => Effect.Effect<void, PortlerError>;
  }
>()("t3/portler/Portler") {}

const make = Effect.gen(function* () {
  const services = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const runner = yield* ProcessRunner.ProcessRunner;
  const scope = yield* Effect.scope;
  const platform = yield* HostProcess.Platform;
  const environment = yield* HostProcess.Environment;
  const recordsDir = path.join(yield* HostProcess.HomeDirectory, ".portler");
  const busy = new Set<string>();
  let readFailed = false;

  const locate = locateCliTool("portler").pipe(Effect.provide(services));

  const execute = Effect.fn("Portler.execute")(function* (
    args: ReadonlyArray<string>,
    options: Partial<ProcessRunner.ProcessRunInput> = {},
  ) {
    const command = yield* locate;
    if (command === null) return yield* new PortlerError({ reason: "not-installed" });
    return yield* runner
      .run({
        command,
        args,
        env: commandEnvironment(environment),
        outputMode: "truncate",
        ...options,
      })
      .pipe(Effect.mapError((cause) => new PortlerError({ reason: "command-failed", cause })));
  });

  const readAll = Effect.fn("Portler.readAll")(function* () {
    const result = yield* execute(["ps", "--all", "--json"], {
      timeout: "60 seconds",
      outputMode: "error",
    });
    // Exit 3 still prints the list: a cluster could not be asked.
    return (yield* decodePsAll(result.stdout).pipe(
      Effect.mapError((cause) => new PortlerError({ reason: "command-failed", cause })),
    )).projects.filter((project) => project.folder !== "gone");
  });
  // Every open client reads the same list.
  const [readCached, invalidate] = yield* Effect.cachedInvalidateWithTTL(
    readAll().pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          readFailed = false;
        }),
      ),
      Effect.tapError((error) => {
        if (readFailed || error.reason === "not-installed") return Effect.void;
        readFailed = true;
        return Effect.logWarning("Could not read what Portler runs", { cause: error });
      }),
      Effect.result,
    ),
    "1500 millis",
  );
  const readProjects = Effect.flatMap(readCached, Effect.fromResult);

  const realPath = (dir: string) =>
    fileSystem.realPath(dir).pipe(Effect.orElseSucceed(() => path.resolve(dir)));

  const isInCheckout = (root: string, dir: string) => {
    const relative = path.relative(root, dir);
    if (relative === "") return true;
    const parts = relative.split(path.sep);
    return (
      parts[0] !== ".." &&
      !path.isAbsolute(relative) &&
      !parts.some((part) => WORKLER_WORKSPACES_DIRS.some((folder) => folder === part))
    );
  };

  /** The projects in `checkout` or a folder of it, without those of workspaces made inside it. */
  const projectsIn = Effect.fn("Portler.projectsIn")(function* (
    checkout: string,
    projects: ReadonlyArray<PsProject>,
  ) {
    const root = yield* realPath(checkout);
    return yield* Effect.filter(
      projects.filter((project) => isInCheckout(root, project.dir)),
      // A folder of it may have become a link to another checkout since Portler recorded it.
      (project) => Effect.map(realPath(project.dir), (dir) => isInCheckout(root, dir)),
    );
  });

  /** A checkout with a portler.yml that Portler never started, so its list does not have it. */
  const neverStarted = Effect.fn("Portler.neverStarted")(function* (checkout: string) {
    for (const name of ["portler.yml", "portler.yaml"]) {
      if (
        yield* fileSystem.exists(path.join(checkout, name)).pipe(Effect.orElseSucceed(() => false))
      ) {
        return true;
      }
    }
    return false;
  });

  const snapshot = Effect.fn("Portler.snapshot")(
    function* ({ dir }: PortlerSubscribeInput) {
      const all = yield* readProjects;
      const found = dir === undefined ? all : yield* projectsIn(dir, all);
      const projects = found.map(toProject);
      if (dir !== undefined && (yield* neverStarted(dir))) {
        const root = yield* realPath(dir);
        if (!found.some((project) => project.dir === root)) {
          projects.unshift({
            dir,
            name: path.basename(dir),
            checkoutName: null,
            mainDir: dir,
            starting: busy.has(root),
            configError: null,
            projectUrl: null,
            services: [],
          });
        }
      }
      return { installed: true, projects } satisfies PortlerSnapshot;
    },
    // A failed read shows as nothing to control; the next one is seconds away.
    Effect.catch((error: PortlerError) =>
      Effect.succeed<PortlerSnapshot>({
        installed: error.reason !== "not-installed",
        projects: [],
      }),
    ),
  );

  const recordsStamp = Effect.forEach(["projects", "runs", "ports.json"], (name) =>
    fileSystem.stat(path.join(recordsDir, name)).pipe(
      Effect.map((info) =>
        Option.match(info.mtime, { onNone: () => 0, onSome: (time) => time.getTime() }),
      ),
      Effect.orElseSucceed(() => 0),
    ),
  ).pipe(Effect.map((times) => times.join(":")));

  const changes: Portler["Service"]["changes"] = (input) =>
    Stream.suspend(() => {
      let last: { stamp: string; readAt: number; settled: boolean } | null = null;
      const poll = Effect.gen(function* () {
        const stamp = `${yield* recordsStamp}:${busy.size}`;
        const now = yield* Clock.currentTimeMillis;
        if (last?.stamp === stamp && last.settled && now - last.readAt < RECHECK_MS) {
          return null;
        }
        const next = yield* snapshot(input);
        last = {
          stamp,
          readAt: now,
          settled: next.projects.every(
            (project) =>
              !project.starting && project.services.every(({ status }) => status !== "starting"),
          ),
        };
        return next;
      });
      return Stream.fromEffectSchedule(poll, Schedule.spaced(POLL_INTERVAL)).pipe(
        Stream.filter((next): next is PortlerSnapshot => next !== null),
        Stream.changesWith(sameSnapshot),
      );
    });

  // The boot service's stop kills everything in its cgroup, dev servers that Portler left running too.
  const scopePrefix =
    platform === "linux" && environment.INVOCATION_ID && environment.XDG_RUNTIME_DIR
      ? yield* resolveCommandPath("systemd-run").pipe(
          Effect.provide(services),
          Effect.map((command) => [command, "--user", "--scope", "--quiet", "--collect", "--"]),
          Effect.orElseSucceed(() => []),
        )
      : [];

  const command = Effect.fn("Portler.command")(function* (
    dir: string,
    args: ReadonlyArray<string>,
    // Setup steps, image builds and health checks run inside this.
    timeout: Duration.Input = "30 minutes",
  ) {
    const portler = yield* locate;
    if (portler === null) return yield* new PortlerError({ reason: "not-installed" });
    const [file, ...rest] = [...scopePrefix, portler, ...args] as [string, ...string[]];
    const result = yield* execute(rest, { command: file, cwd: dir, timeout });
    if (result.code === 0) return;
    const text = NodeUtil.stripVTControlCharacters(result.stderr.trim() || result.stdout.trim());
    const at = text.lastIndexOf("[portler] error: ");
    return yield* new PortlerError({
      reason: "command-failed",
      ...(text
        ? {
            diagnostics:
              at < 0
                ? text.slice(-DIAGNOSTICS_MAX_LENGTH)
                : text.slice(at + "[portler] error: ".length).slice(0, DIAGNOSTICS_MAX_LENGTH),
          }
        : {}),
    });
  });

  const share = Effect.fn("Portler.share")(function* (dir: string, target: string) {
    yield* invalidate;
    const running =
      (yield* readProjects)
        .find((project) => project.dir === dir)
        ?.services.filter((service) => isLive(service) && service.earlierRun !== true) ?? [];
    const next = yield* Effect.fromResult(shareCommand(running, target));
    const previous = yield* Effect.fromResult(
      shareCommand(running, running.find((service) => service.share !== null)?.share ?? null),
    );
    yield* command(dir, downArgs(running));
    // Portler checks the network only now, so a stopped Tailscale would leave nothing running.
    yield* command(dir, next).pipe(
      Effect.tapError(() => command(dir, previous).pipe(Effect.ignore)),
    );
  });

  const down = Effect.fn("Portler.down")(function* (dir: string, names: ReadonlyArray<string>) {
    const project = (yield* readProjects).find((candidate) => candidate.dir === dir);
    const chosen =
      project?.services.filter(({ name }) => names.length === 0 || names.includes(name)) ?? [];
    yield* command(dir, [...downArgs(chosen), ...names]);
  });

  const run: Portler["Service"]["run"] = Effect.fn("Portler.run")(function* (input) {
    const dir = yield* realPath(input.dir);
    if (busy.has(dir)) return yield* new PortlerError({ reason: "busy" });
    busy.add(dir);
    const work =
      input.action === "share"
        ? share(dir, input.share ?? "none")
        : input.action === "down"
          ? down(dir, input.services)
          : command(dir, [
              input.action,
              ...(input.action === "up" ? ["-d"] : []),
              ...(input.action === "up" && input.share ? ["--share", input.share] : []),
              ...input.services,
            ]);
    const fiber = yield* work.pipe(
      Effect.ensuring(
        Effect.sync(() => {
          busy.delete(dir);
        }).pipe(Effect.andThen(invalidate)),
      ),
      Effect.forkIn(scope),
    );
    return yield* Fiber.join(fiber);
  });

  const readLogs = Effect.fn("Portler.readLogs")(function* (input: PortlerLogsInput) {
    const result = yield* execute(["logs", input.service, "--tail", String(LOG_TAIL_LINES)], {
      cwd: input.dir,
      timeout: "20 seconds",
    });
    // Docker prints a container's stderr there; Portler's own notes ("no log yet") go there too.
    const text = NodeUtil.stripVTControlCharacters(
      [result.stdout, result.stderr].join("").trimEnd(),
    );
    return { text: text.slice(-LOG_MAX_CHARS) } satisfies PortlerLogsResult;
  });
  const logs: Portler["Service"]["logs"] = (input) =>
    Stream.suspend(() => {
      // One slow or failed read must not end a view that shows output already.
      let failuresLeft = 0;
      const poll = readLogs(input).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            failuresLeft = LOG_FAILURES_ALLOWED;
          }),
        ),
        Effect.catch((error) => (failuresLeft-- > 0 ? Effect.succeed(null) : Effect.fail(error))),
      );
      return Stream.fromEffectSchedule(poll, Schedule.spaced(POLL_INTERVAL)).pipe(
        Stream.filter((next): next is PortlerLogsResult => next !== null),
        Stream.changesWith((left, right) => left.text === right.text),
      );
    });

  const activeIn = Effect.fn("Portler.activeIn")(function* (checkout: string) {
    return (yield* projectsIn(checkout, yield* readProjects)).filter(isActive);
  });
  const isBusyIn = Effect.fn("Portler.isBusyIn")(function* (checkout: string) {
    const root = yield* realPath(checkout);
    return [...busy].some((dir) => isInCheckout(root, dir));
  });

  const runsIn: Portler["Service"]["runsIn"] = Effect.fn("Portler.runsIn")(function* (checkout) {
    if (yield* isBusyIn(checkout)) return true;
    return yield* activeIn(checkout).pipe(
      Effect.map((projects) => projects.length > 0),
      Effect.catch((error) => Effect.succeed(error.reason !== "not-installed")),
    );
  });

  const stopIn: Portler["Service"]["stopIn"] = Effect.fn("Portler.stopIn")(function* (checkout) {
    if (yield* isBusyIn(checkout)) return yield* new PortlerError({ reason: "busy" });
    // Something may have started since the list was read for a view.
    yield* invalidate;
    const projects = yield* activeIn(checkout).pipe(
      Effect.catch((error) =>
        error.reason === "not-installed"
          ? Effect.succeed([])
          : Effect.logWarning("Could not look for Portler services before removing a checkout", {
              checkout,
              cause: error,
            }).pipe(Effect.as([])),
      ),
    );
    yield* Effect.forEach(
      projects,
      (project) => {
        const { dir } = project;
        if (busy.has(dir)) return Effect.fail(new PortlerError({ reason: "busy" }));
        busy.add(dir);
        return command(dir, downArgs(project.services), "3 minutes").pipe(
          // With Docker off, say, nothing is known to run, and the folder must stay deletable.
          Effect.catch((error) =>
            isProvenActive(project)
              ? Effect.fail(error)
              : Effect.logWarning("Could not stop services that Portler cannot look up", {
                  dir,
                  cause: error,
                }),
          ),
          Effect.ensuring(Effect.sync(() => busy.delete(dir))),
        );
      },
      { discard: true },
    ).pipe(Effect.ensuring(invalidate));
  });

  return Portler.of({ changes, run, logs, runsIn, stopIn });
});

export const layer = Layer.effect(Portler, make).pipe(Layer.provide(ProcessRunner.layer));
