import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as ProjectMultiRepoResolver from "./ProjectMultiRepoResolver.ts";

// Folders a project tracks by hand, by workspace root.
const tracked = new Map<string, ReadonlyArray<string>>();

const TestLayer = ProjectMultiRepoResolver.layer.pipe(
  Layer.provide(
    Layer.mock(ProjectStore.ProjectStoreV2)({
      findActiveByWorkspaceRoot: (workspaceRoot) =>
        Effect.succeed(
          tracked.has(workspaceRoot)
            ? Option.some({
                trackedFolders: (tracked.get(workspaceRoot) ?? []).map((folder) => ({
                  path: folder,
                  name: folder,
                })),
              } as never)
            : Option.none(),
        ),
    }),
  ),
  Layer.provideMerge(GitVcsDriver.layer),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-multi-repo-resolver-" })),
  Layer.provideMerge(VcsProcess.layer),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

const git = (cwd: string, args: ReadonlyArray<string>) =>
  GitVcsDriver.GitVcsDriver.pipe(
    Effect.flatMap((driver) =>
      driver.execute({ operation: "ProjectMultiRepoResolver.test", cwd, args, timeoutMs: 10_000 }),
    ),
  );

it.layer(TestLayer)("ProjectMultiRepoResolver", (it) => {
  it.effect("lists each member with its origin, without credentials", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const resolver = yield* ProjectMultiRepoResolver.ProjectMultiRepoResolver;
      const root = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-multi-repo-root-" });
      for (const member of ["api", "web", "docs", ".github"]) {
        yield* fileSystem.makeDirectory(path.join(root, member));
        yield* git(path.join(root, member), ["init"]);
      }
      yield* git(path.join(root, "api"), [
        "remote",
        "add",
        "origin",
        "https://user:token@github.com/acme/api.git",
      ]);
      // Another machine can't clone a local path, so it counts as no remote.
      yield* git(path.join(root, "docs"), ["remote", "add", "origin", "/srv/git/docs.git"]);
      // A linked worktree has a `.git` file rather than a folder.
      yield* git(path.join(root, "api"), [
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.com",
        "commit",
        "--allow-empty",
        "-m",
        "init",
      ]);
      yield* git(path.join(root, "api"), ["worktree", "add", "-b", "linked", "../linked"]);

      // The linked worktree follows another repository, so it is no member of its own.
      const resolved = yield* resolver.resolve(root);
      assert.deepEqual(
        [...(resolved?.members ?? [])].sort((left, right) => left.path.localeCompare(right.path)),
        [
          { path: ".github", remoteUrl: null },
          { path: "api", remoteUrl: "https://github.com/acme/api.git" },
          { path: "docs", remoteUrl: null },
          { path: "web", remoteUrl: null },
        ],
      );
      assert.isNull(yield* resolver.resolve(path.join(root, "api")));

      // A hidden repository listed in a workspace file is listed once; a link out or one
      // t3.json ignores is not listed.
      const elsewhere = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-multi-repo-out-" });
      yield* git(elsewhere, ["init"]);
      yield* fileSystem.symlink(elsewhere, path.join(root, ".linked"));
      yield* fileSystem.makeDirectory(path.join(root, ".ignored"));
      yield* git(path.join(root, ".ignored"), ["init"]);
      yield* fileSystem.writeFileString(
        path.join(root, "t3.json"),
        JSON.stringify({ ignoreRepositories: [".ignored"] }),
      );
      yield* fileSystem.writeFileString(
        path.join(root, "shop.code-workspace"),
        JSON.stringify({ folders: [{ path: ".github" }, { path: "api" }] }),
      );
      // A deep member the project tracks by hand counts, as after cloning it on another machine.
      const deep = path.join(root, "services", "backend", "api");
      yield* fileSystem.makeDirectory(deep, { recursive: true });
      yield* git(deep, ["init"]);
      tracked.set(root, [deep]);
      const again = yield* resolver.resolve(root, { refresh: true });
      assert.deepEqual((again?.members ?? []).map((member) => member.path).toSorted(), [
        ".github",
        "api",
        "docs",
        "services/backend/api",
        "web",
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("offers no repositories inside a repository or inside T3's own folders", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { baseDir } = yield* ServerConfig.ServerConfig;
      const resolver = yield* ProjectMultiRepoResolver.ProjectMultiRepoResolver;

      const outer = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-multi-repo-outer-" });
      yield* git(outer, ["init"]);
      yield* fileSystem.makeDirectory(path.join(outer, "vendor", "lib"), { recursive: true });
      yield* git(path.join(outer, "vendor", "lib"), ["init"]);
      assert.isNull(yield* resolver.resolve(path.join(outer, "vendor")));

      // Scratch threads can hold repositories an agent cloned.
      const scratchThread = path.join(baseDir, "scratch", "thread-1");
      yield* fileSystem.makeDirectory(path.join(scratchThread, "clone"), { recursive: true });
      yield* git(path.join(scratchThread, "clone"), ["init"]);
      assert.isNull(yield* resolver.resolve(path.join(baseDir, "scratch")));
    }).pipe(Effect.scoped),
  );
});
