import * as NodeModule from "node:module";
import * as NodeWorkerThreads from "node:worker_threads";

import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { compareSemverVersions } from "@t3tools/shared/semver";

import packageJson from "../../package.json" with { type: "json" };
import { locateCliTool } from "../cliTools/locateCliTool.ts";
import * as ProcessRunner from "../processRunner.ts";
import { workerThreadEnvironment } from "../process/workerThreadEnvironment.ts";

type WorklerMethod =
  | "createWorkspace"
  | "identifyWorkspace"
  | "inspectProject"
  | "listWorkspaces"
  | "removeWorkspace";

/** A lazy, server-local adapter for Workler's workspace library. */
export type WorklerLibrary = Pick<typeof import("workler"), WorklerMethod>;

export type WorklerWorkspaceErrorCode =
  | import("workler").WorklerErrorCode
  | "LIBRARY_UNAVAILABLE"
  | "UNEXPECTED";

/** What one Workler library call threw, in a form that survives a worker thread. */
class WorklerCallFailure extends Schema.TaggedError<WorklerCallFailure>()("WorklerCallFailure", {
  code: Schema.String,
  detail: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

/** Runs one Workler library call. */
export type WorklerRunner = <M extends WorklerMethod>(
  method: M,
  args: Parameters<WorklerLibrary[M]>,
) => Effect.Effect<ReturnType<WorklerLibrary[M]>, WorklerCallFailure>;

export class WorklerWorkspaceError extends Schema.TaggedError<WorklerWorkspaceError>()(
  "WorklerWorkspaceError",
  {
    operation: Schema.String,
    root: Schema.String,
    code: Schema.String,
    detail: Schema.String,
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {
  override get message(): string {
    return `Workler workspace operation failed in ${this.operation} (${this.root}): ${this.detail}`;
  }
}

export interface WorklerCreateWorkspaceInput {
  readonly root: string;
  readonly name: string;
  readonly base?: string | undefined;
  readonly branch?: string | undefined;
  readonly checkout?: string | undefined;
  /** An absolute folder to clone into instead of the repository's workspaces folder. */
  readonly target?: string | undefined;
}

/** The Workler clone at a folder: the repository it came from and its name there. */
export interface WorklerWorkspaceIdentity {
  readonly root: string;
  readonly name: string;
  readonly path: string;
}

export interface WorklerWorkspaceSummary {
  readonly name: string;
  readonly path: string;
  readonly isMain: boolean;
  readonly isClone: boolean;
  readonly broken: string | null;
  readonly branch: string | null;
}

export interface WorklerCreatedWorkspace {
  readonly name: string;
  readonly path: string;
  readonly branch: string | null;
  readonly head: string | null;
  readonly detached: boolean;
}

/** A plain folder whose `.workler` lists member repositories (a Workler project group). */
export interface WorklerGroup {
  /** Member paths relative to the group root, as written in `.workler`. */
  readonly projects: ReadonlyArray<string>;
}

export class WorklerWorkspaceService extends Context.Service<
  WorklerWorkspaceService,
  {
    readonly createWorkspace: (
      input: WorklerCreateWorkspaceInput,
    ) => Effect.Effect<WorklerCreatedWorkspace, WorklerWorkspaceError>;
    readonly listWorkspaces: (
      root: string,
    ) => Effect.Effect<ReadonlyArray<WorklerWorkspaceSummary>, WorklerWorkspaceError>;
    readonly removeWorkspace: (input: {
      readonly root: string;
      readonly name: string;
      readonly force?: boolean | undefined;
      /** The folder a workspace made with `target` must be at. */
      readonly target?: string | undefined;
    }) => Effect.Effect<{ readonly name: string; readonly path: string }, WorklerWorkspaceError>;
    /** The clone at exactly `dir`, or null when it is not one. Reads only. */
    readonly identifyWorkspace: (
      dir: string,
    ) => Effect.Effect<WorklerWorkspaceIdentity | null, WorklerWorkspaceError>;
    /** The group at `root`, or null when `root` is a repository or a plain folder. */
    readonly inspectGroup: (
      root: string,
    ) => Effect.Effect<WorklerGroup | null, WorklerWorkspaceError>;
  }
>()("t3/vcs/WorklerWorkspaceService") {}

const UNEXPECTED_DETAIL = "Workler workspace operation failed unexpectedly.";

/** Drops Workler's last line telling the user the partial workspace is still there. */
function withoutLeftInPlaceHint(detail: string): string {
  const lines = detail.split("\n");
  return lines.length > 1 && lines.at(-1)?.includes("left in place")
    ? lines.slice(0, -1).join("\n")
    : detail;
}

function toCallFailure(cause: unknown): WorklerCallFailure {
  return cause instanceof Error && "code" in cause && typeof cause.code === "string"
    ? new WorklerCallFailure({
        code: cause.code as WorklerWorkspaceErrorCode,
        detail: cause.message,
        cause,
      })
    : new WorklerCallFailure({ code: "UNEXPECTED", detail: UNEXPECTED_DETAIL, cause });
}

// Workler fails fast with LOCKED instead of waiting for another write to the
// same project, and a group write also locks its member repositories.
// In-process calls used to serialize writes; on workers they must queue.
// The lock files name this process, so the queue is per process too.
const worklerWrites = Semaphore.makeUnsafe(1);
// Reads hold no lock, but each one starts a thread and several git processes,
// so only a few run at once and rapid branch-picker refreshes wait their turn.
const worklerReads = Semaphore.makeUnsafe(4);

// Waiting for the queue stays interruptible. Once a write starts it always
// finishes, cleanup included: stopping it would leave Workler's project lock
// behind, owned by this still-running process.
const write = <A, E>(effect: Effect.Effect<A, E>) =>
  worklerWrites.withPermits(1)(Effect.uninterruptible(effect));
const read = <A, E>(effect: Effect.Effect<A, E>) => worklerReads.withPermits(1)(effect);

/** Builds the service over a runner; tests use it to control when calls finish. */
export const makeFromRunner = (run: WorklerRunner): WorklerWorkspaceService["Service"] => {
  const call = <M extends WorklerMethod>(
    operation: string,
    root: string,
    method: M,
    args: Parameters<WorklerLibrary[M]>,
  ) =>
    run(method, args).pipe(
      Effect.mapError(
        (failure) =>
          new WorklerWorkspaceError({
            operation,
            root,
            code: failure.code,
            detail: failure.detail,
            cause: failure.cause,
          }),
      ),
    );

  return WorklerWorkspaceService.of({
    createWorkspace: Effect.fn("WorklerWorkspaceService.createWorkspace")((input) =>
      write(
        call("WorklerWorkspaceService.createWorkspace", input.root, "createWorkspace", [
          input.root,
          {
            name: input.name,
            ...(input.base === undefined ? {} : { base: input.base }),
            ...(input.branch === undefined ? {} : { branch: input.branch }),
            ...(input.checkout === undefined ? {} : { checkout: input.checkout }),
            ...(input.target === undefined ? {} : { target: input.target }),
            // T3 runs the project's own setup script for new worktrees.
            setup: false,
          },
        ]).pipe(
          Effect.map((created) => ({
            name: created.name,
            path: created.path,
            branch: created.branch ?? null,
            head: created.head ?? null,
            detached: created.detached,
          })),
          // SETUP_FAILED means cloning had begun: Workler's plan already saw the
          // folder was new, and it leaves the partial workspace for inspection.
          // T3 users never see that folder, so remove it.
          Effect.catchIf(
            (error) => error.code === "SETUP_FAILED",
            (error) =>
              call("WorklerWorkspaceService.createWorkspace", input.root, "removeWorkspace", [
                input.root,
                input.name,
                { force: true, ...(input.target === undefined ? {} : { target: input.target }) },
              ]).pipe(
                Effect.matchEffect({
                  onFailure: (cleanup) =>
                    Effect.logWarning("Could not remove a partially created Workler workspace", {
                      root: input.root,
                      name: input.name,
                      detail: cleanup.detail,
                    }).pipe(Effect.andThen(Effect.fail(error))),
                  onSuccess: () =>
                    Effect.fail(
                      new WorklerWorkspaceError({
                        operation: error.operation,
                        root: error.root,
                        code: error.code,
                        detail: withoutLeftInPlaceHint(error.detail),
                        cause: error.cause,
                      }),
                    ),
                }),
              ),
          ),
        ),
      ),
    ),
    listWorkspaces: Effect.fn("WorklerWorkspaceService.listWorkspaces")((root) =>
      read(
        call("WorklerWorkspaceService.listWorkspaces", root, "listWorkspaces", [root]).pipe(
          Effect.map((workspaces) =>
            workspaces.map((workspace) => ({
              name: workspace.name,
              path: workspace.path,
              isMain: workspace.isMain,
              isClone: workspace.isClone,
              broken: workspace.broken ?? null,
              branch: workspace.branch ?? null,
            })),
          ),
        ),
      ),
    ),
    removeWorkspace: Effect.fn("WorklerWorkspaceService.removeWorkspace")((input) =>
      write(
        call("WorklerWorkspaceService.removeWorkspace", input.root, "removeWorkspace", [
          input.root,
          input.name,
          {
            ...(input.force === undefined ? {} : { force: input.force }),
            ...(input.target === undefined ? {} : { target: input.target }),
          },
        ]).pipe(Effect.map((removed) => ({ name: removed.name, path: removed.path }))),
      ),
    ),
    identifyWorkspace: Effect.fn("WorklerWorkspaceService.identifyWorkspace")((dir) =>
      read(
        call("WorklerWorkspaceService.identifyWorkspace", dir, "identifyWorkspace", [dir]).pipe(
          // The worker sends a missing identity as null.
          Effect.map((identity) =>
            identity == null
              ? null
              : { root: identity.root, name: identity.name, path: identity.path },
          ),
        ),
      ),
    ),
    inspectGroup: Effect.fn("WorklerWorkspaceService.inspectGroup")((root) =>
      read(
        call("WorklerWorkspaceService.inspectGroup", root, "inspectProject", [root]).pipe(
          Effect.map((info) => (info.isGroup ? { projects: info.projects } : null)),
        ),
      ),
    ),
  });
};

const runInProcess =
  (library: Effect.Effect<WorklerLibrary, WorklerWorkspaceError>): WorklerRunner =>
  (method, args) =>
    library.pipe(
      Effect.mapError(
        (error) =>
          new WorklerCallFailure({ code: error.code, detail: error.detail, cause: error.cause }),
      ),
      Effect.flatMap((resolved) =>
        Effect.try({
          try: () =>
            (resolved[method] as (...input: ReadonlyArray<unknown>) => unknown)(
              ...args,
            ) as ReturnType<WorklerLibrary[typeof method]>,
          catch: toCallFailure,
        }),
      ),
    );

/** Builds the service over an in-process library; the server uses `make` instead. */
export const makeFromLibrary = (
  library: Effect.Effect<WorklerLibrary, WorklerWorkspaceError>,
): WorklerWorkspaceService["Service"] => makeFromRunner(runInProcess(library));

/** The worker could not start or load Workler, so nothing has run yet. */
class WorklerWorkerUnavailable extends Schema.TaggedError<WorklerWorkerUnavailable>()(
  "WorklerWorkerUnavailable",
  { cause: Schema.Defect() },
) {}

// Workler shells out to git synchronously. One call can take seconds (cloning
// every member of a group) and even a listing runs several git commands per
// workspace, so each call runs on its own worker thread.
const WORKLER_WORKER_SOURCE = String.raw`
"use strict";
const { parentPort, workerData } = require("node:worker_threads");
let workler;
try {
  workler = require(workerData.libraryPath);
} catch (error) {
  parentPort.postMessage({
    _tag: "unavailable",
    message: error instanceof Error ? error.message : String(error),
  });
}
if (workler) {
  try {
    const value = workler[workerData.method](...workerData.args);
    parentPort.postMessage({
      _tag: "success",
      value: value === undefined ? null : JSON.parse(JSON.stringify(value)),
    });
  } catch (error) {
    parentPort.postMessage({
      _tag: "failure",
      code: error && typeof error.code === "string" ? error.code : null,
      message: error instanceof Error ? error.message : String(error),
    });
  }
}
`;

type WorklerWorkerMessage =
  | { readonly _tag: "unavailable"; readonly message: string }
  | { readonly _tag: "success"; readonly value: unknown }
  | { readonly _tag: "failure"; readonly code: string | null; readonly message: string };

/** Runs one Workler call in a fresh worker thread. Exported for tests. */
export const runInWorker = (
  libraryPath: string,
  method: WorklerMethod,
  args: ReadonlyArray<unknown>,
): Effect.Effect<unknown, WorklerCallFailure | WorklerWorkerUnavailable> =>
  Effect.callback<unknown, WorklerCallFailure | WorklerWorkerUnavailable>((resume) => {
    let worker: NodeWorkerThreads.Worker;
    try {
      worker = new NodeWorkerThreads.Worker(WORKLER_WORKER_SOURCE, {
        eval: true,
        env: workerThreadEnvironment(undefined),
        workerData: { libraryPath, method, args },
      });
    } catch (cause) {
      resume(Effect.fail(new WorklerWorkerUnavailable({ cause })));
      return;
    }
    let settled = false;
    let stopped: Promise<unknown> = Promise.resolve();
    const stop = () => {
      if (!settled) {
        settled = true;
        stopped = worker.terminate().catch(() => undefined);
      }
      return stopped;
    };
    const settle = (
      result: Effect.Effect<unknown, WorklerCallFailure | WorklerWorkerUnavailable>,
    ) => {
      if (settled) return;
      void stop();
      resume(result);
    };
    worker.once("message", (message: WorklerWorkerMessage) => {
      switch (message._tag) {
        case "success":
          return settle(Effect.succeed(message.value));
        case "failure":
          return settle(
            Effect.fail(
              message.code === null
                ? new WorklerCallFailure({
                    code: "UNEXPECTED",
                    detail: UNEXPECTED_DETAIL,
                    cause: message.message,
                  })
                : new WorklerCallFailure({
                    code: message.code as WorklerWorkspaceErrorCode,
                    detail: message.message,
                  }),
            ),
          );
        case "unavailable":
          return settle(Effect.fail(new WorklerWorkerUnavailable({ cause: message.message })));
      }
    });
    worker.once("error", (cause) =>
      settle(
        Effect.fail(
          new WorklerCallFailure({ code: "UNEXPECTED", detail: UNEXPECTED_DETAIL, cause }),
        ),
      ),
    );
    worker.once("exit", (code) =>
      settle(
        Effect.fail(
          new WorklerCallFailure({
            code: "UNEXPECTED",
            detail: `The Workler worker exited with code ${code} before replying.`,
          }),
        ),
      ),
    );
    // Only reads can be interrupted (writes run uninterruptibly), and a read
    // holds no lock, so stopping its worker is safe. The worker can only stop
    // once its git call returns, so wait for that: the read keeps its place in
    // the read limit until then.
    return Effect.promise(stop);
  });

// Workler stays external to the CLI bundle because it reads its own
// package.json at load. Inside the Node single-executable (the Windows WSL
// runtime), `import()` cannot load files from disk, while `require` always
// reads the real filesystem.
const requireForWorkler = NodeModule.createRequire(import.meta.url);

const makeBundledRunner = Effect.gen(function* () {
  const library = yield* Effect.cached(
    Effect.try({
      try: () => requireForWorkler("workler") as WorklerLibrary,
      catch: (cause) =>
        new WorklerWorkspaceError({
          operation: "WorklerWorkspaceService.loadLibrary",
          root: "",
          code: "LIBRARY_UNAVAILABLE",
          detail: "The bundled Workler library could not be loaded by this server install.",
          cause,
        }),
    }),
  );
  const inProcess = runInProcess(library);
  const libraryPath = yield* Effect.cached(
    Effect.try({
      try: () => requireForWorkler.resolve("workler"),
      catch: (cause) => new WorklerWorkerUnavailable({ cause }),
    }),
  );
  const run: WorklerRunner = (method, args) =>
    libraryPath.pipe(
      Effect.flatMap((path) => runInWorker(path, method, args)),
      Effect.catchTags({ WorklerWorkerUnavailable: () => inProcess(method, args) }),
    ) as Effect.Effect<ReturnType<WorklerLibrary[typeof method]>, WorklerCallFailure>;
  return run;
});

/**
 * The bundled library alone, whatever this machine has installed.
 * @public
 */
export const make = Effect.map(makeBundledRunner, makeFromRunner);

const WORKLER_API_VERSION = 1;
const UNUSABLE_CLI_TTL = Duration.toMillis("5 minutes");
const decodeCliVersion = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Struct({ version: Schema.String, api: Schema.Int })),
);
const decodeCliReply = Schema.decodeEffect(
  Schema.fromJsonString(
    Schema.Union([
      Schema.Struct({ ok: Schema.Literal(true), value: Schema.Unknown }),
      Schema.Struct({
        ok: Schema.Literal(false),
        code: Schema.NullOr(Schema.String),
        message: Schema.String,
      }),
    ]),
  ),
);
const OptionalText = Schema.optionalKey(Schema.NullOr(Schema.String));
/** What T3 reads of each reply. Another shape is an error here, not a crash where it is read. */
const decodeCliValue = {
  createWorkspace: Schema.decodeUnknownEffect(
    Schema.Struct({
      name: Schema.String,
      path: Schema.String,
      branch: OptionalText,
      head: OptionalText,
      detached: Schema.Boolean,
    }),
  ),
  listWorkspaces: Schema.decodeUnknownEffect(
    Schema.Array(
      Schema.Struct({
        name: Schema.String,
        path: Schema.String,
        isMain: Schema.Boolean,
        isClone: Schema.Boolean,
        broken: OptionalText,
        branch: OptionalText,
      }),
    ),
  ),
  removeWorkspace: Schema.decodeUnknownEffect(
    Schema.Struct({ name: Schema.String, path: Schema.String }),
  ),
  identifyWorkspace: Schema.decodeUnknownEffect(
    Schema.NullOr(Schema.Struct({ root: Schema.String, name: Schema.String, path: Schema.String })),
  ),
  inspectProject: Schema.decodeUnknownEffect(
    Schema.Struct({
      isGroup: Schema.Boolean,
      projects: Schema.Array(Schema.String),
    }),
  ),
} satisfies Record<WorklerMethod, unknown>;
const encodeCliRequest = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/**
 * Runs calls through the Workler installed on this machine, so its fixes arrive without a T3
 * release. The bundled library stays the fallback for machines without one, or with one that has
 * no `workler api` or is older than the library.
 */
const makeCliRunner = Effect.fn("WorklerWorkspaceService.makeCliRunner")(function* (
  bundled: WorklerRunner,
) {
  const services = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const fileSystem = yield* FileSystem.FileSystem;
  const processes = yield* ProcessRunner.ProcessRunner;
  const environment = yield* HostProcess.Environment;
  // Read for each call: installing a tool adds its folder to PATH.
  const cliEnv = () => ({ ...environment, WORKLER_NO_UPDATE_CHECK: "1" });
  let probed: { readonly key: string; readonly usable: boolean; readonly at: number } | null = null;

  /**
   * The installed Workler to run, checked again whenever an update replaced its file. An unusable
   * one is asked again after a while: the check can hit an update halfway, and the file of a
   * version manager's shim never changes.
   */
  const usableCli = Effect.gen(function* () {
    const command = yield* locateCliTool("workler").pipe(Effect.provide(services));
    if (command === null) return null;
    const file = yield* fileSystem.realPath(command);
    const { mtime, size } = yield* fileSystem.stat(file);
    const key = `${file}:${Option.getOrUndefined(mtime)?.getTime()}:${size}`;
    const now = yield* Clock.currentTimeMillis;
    if (probed?.key !== key || (!probed.usable && now - probed.at > UNUSABLE_CLI_TTL)) {
      const usable = yield* processes
        .run({ command, args: ["version", "--json"], env: cliEnv(), timeout: "10 seconds" })
        .pipe(
          Effect.flatMap((result) => decodeCliVersion(result.stdout)),
          Effect.map(
            ({ version, api }) =>
              api === WORKLER_API_VERSION &&
              compareSemverVersions(version, packageJson.dependencies.workler) >= 0,
          ),
          Effect.orElseSucceed(() => false),
        );
      probed = { key, usable, at: now };
    }
    return probed.usable ? command : null;
  }).pipe(Effect.orElseSucceed(() => null));

  const unexpected = (cause: unknown) =>
    new WorklerCallFailure({ code: "UNEXPECTED", detail: UNEXPECTED_DETAIL, cause });

  const run = Effect.fnUntraced(function* (method: WorklerMethod, args: ReadonlyArray<unknown>) {
    const command = yield* usableCli;
    const callBundled = bundled(method, args as never) as Effect.Effect<
      unknown,
      WorklerCallFailure
    >;
    if (command === null) return yield* callBundled;
    const output = yield* processes
      .run({
        command,
        args: ["api"],
        stdin: encodeCliRequest({ method, args }),
        env: cliEnv(),
        // Cloning a large group takes minutes. A write is not interruptible, so this bounds reads.
        timeout: "30 minutes",
      })
      .pipe(
        Effect.asSome,
        Effect.catchTags({
          // Nothing ran: an update may be replacing the file right now.
          ProcessSpawnError: () => Effect.succeedNone,
        }),
        Effect.mapError(unexpected),
      );
    if (Option.isNone(output)) return yield* callBundled;
    const reply = yield* decodeCliReply(output.value.stdout).pipe(Effect.mapError(unexpected));
    if (reply.ok) {
      const decoded: Effect.Effect<unknown, Schema.SchemaError> = decodeCliValue[method](
        reply.value,
      );
      return yield* decoded.pipe(Effect.mapError(unexpected));
    }
    return yield* reply.code === null
      ? new WorklerCallFailure({
          code: "UNEXPECTED",
          detail: UNEXPECTED_DETAIL,
          cause: reply.message,
        })
      : new WorklerCallFailure({ code: reply.code, detail: reply.message });
  });
  return run as WorklerRunner;
});

export const layer = Layer.effect(
  WorklerWorkspaceService,
  makeBundledRunner.pipe(Effect.flatMap(makeCliRunner), Effect.map(makeFromRunner)),
).pipe(Layer.provide(ProcessRunner.layer));
