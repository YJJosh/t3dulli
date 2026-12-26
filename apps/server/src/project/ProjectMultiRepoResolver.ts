import { type ProjectMultiRepo } from "@t3tools/contracts/environment";
import { T3_PROJECT_FILE_NAME } from "@t3tools/contracts/t3ProjectFile";
import {
  isNetworkGitRemoteUrl,
  parseOriginUrlFromGitConfig,
  redactGitRemoteUrl,
} from "@t3tools/shared/git";
import * as Cache from "effect/Cache";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import { parseT3ProjectFile } from "@t3tools/shared/t3ProjectFile";
import { discoverFolders } from "../workspace/WorkspaceFolders.ts";

const CACHE_CAPACITY = 512;
// Git's and Workler's own folders, never members.
const NOT_MEMBERS = new Set([".git", ".worktrees", ".workspaces"]);
// Snapshots resolve every project. A finished "Set up on this PC" clone refreshes its entry.
// A repository cloned or deleted by hand shows within this lifetime.
const CACHE_TTL = Duration.minutes(1);

/**
 * Clients use member remotes to deduplicate projects across environments and clone
 * them elsewhere, so local-path remotes count as absent. Members are the repositories
 * upstream's discovery finds inside a project folder that is not a repository itself.
 */
export class ProjectMultiRepoResolver extends Context.Service<
  ProjectMultiRepoResolver,
  {
    readonly invalidate: (workspaceRoot: string) => Effect.Effect<void>;
    readonly resolve: (
      workspaceRoot: string,
      options?: { readonly refresh?: boolean },
    ) => Effect.Effect<ProjectMultiRepo | null>;
  }
>()("t3/project/ProjectMultiRepoResolver") {}

/** @public */
export const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { baseDir } = yield* ServerConfig.ServerConfig;
  const git = yield* GitVcsDriver.GitVcsDriver;
  const projectStore = yield* ProjectStore.ProjectStoreV2;

  // Members are usually full clones, so their remotes are in `.git/config` and
  // reading it spares a git process. A linked worktree or submodule has a
  // `.git` file instead; only then ask git, which would otherwise walk up into
  // a repository around the group.
  const readRemoteUrl = Effect.fn("ProjectMultiRepoResolver.readRemoteUrl")(function* (
    repository: string,
  ) {
    const dotGit = path.join(repository, ".git");
    const info = yield* fileSystem.stat(dotGit);
    if (info.type === "Directory") {
      return parseOriginUrlFromGitConfig(
        yield* fileSystem.readFileString(path.join(dotGit, "config")),
      );
    }
    return info.type === "File"
      ? yield* git.readConfigValue(repository, "remote.origin.url")
      : null;
  });

  const remoteUrl = (repository: string) =>
    readRemoteUrl(repository).pipe(
      Effect.map((url) =>
        url === null || !isNetworkGitRemoteUrl(url) ? null : redactGitRemoteUrl(url),
      ),
      Effect.orElseSucceed(() => null),
    );

  // Scratch and T3's worktrees are T3's own folders, never a group, even when
  // an agent cloned repositories into one.
  const insideT3Home = (workspaceRoot: string) => {
    const relative = path.relative(baseDir, path.resolve(workspaceRoot));
    return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
  };

  const describe = Effect.fn("ProjectMultiRepoResolver.describe")(function* (
    workspaceRoot: string,
  ) {
    if (insideT3Home(workspaceRoot)) return null;
    const root = path.resolve(workspaceRoot);
    // A folder in a repository belongs to that repository's own clone.
    for (let dir = root; ; dir = path.dirname(dir)) {
      if (yield* fileSystem.exists(path.join(dir, ".git")).pipe(Effect.orElseSucceed(() => true)))
        return null;
      if (path.dirname(dir) === dir) break;
    }
    const discovered = yield* discoverFolders(root).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
    );
    // Discovery skips dot folders, but a cloned member such as `.github` is a repository too. Like
    // discovery, it must really be inside the project and not ignored in its t3.json.
    const realRoot = yield* fileSystem.realPath(root).pipe(Effect.orElseSucceed(() => root));
    const ignored = (
      parseT3ProjectFile(
        yield* fileSystem
          .readFileString(path.join(root, T3_PROJECT_FILE_NAME))
          .pipe(Effect.orElseSucceed(() => "")),
      )?.ignoreRepositories ?? []
    ).map((entry) => path.resolve(root, entry));
    const hidden = yield* Effect.filter(
      (yield* fileSystem.readDirectory(root).pipe(Effect.orElseSucceed(() => []))).filter(
        (entry) =>
          entry.startsWith(".") &&
          !NOT_MEMBERS.has(entry.toLowerCase()) &&
          !ignored.includes(path.join(root, entry)),
      ),
      (entry) =>
        Effect.all([
          fileSystem.realPath(path.join(root, entry)),
          fileSystem.stat(path.join(root, entry, ".git")),
        ]).pipe(
          Effect.map(
            ([real, git]) => real === path.join(realRoot, entry) && git.type === "Directory",
          ),
          Effect.orElseSucceed(() => false),
        ),
    );
    // Folders the project tracks by hand inside its folder count too, such as a deep member a
    // multi-repo clone added that discovery does not reach.
    const project = yield* projectStore
      .findActiveByWorkspaceRoot(workspaceRoot)
      .pipe(Effect.orElseSucceed(() => Option.none()));
    const trackedInside = yield* Effect.filter(
      Option.match(project, { onNone: () => [], onSome: (row) => row.trackedFolders })
        .map((folder) => path.resolve(folder.path))
        .filter((folder) => folder.startsWith(`${root}${path.sep}`)),
      (folder) =>
        fileSystem.exists(path.join(folder, ".git")).pipe(Effect.orElseSucceed(() => false)),
    );
    const found = [
      ...new Set([
        ...discovered.map((folder) => path.resolve(folder.path)),
        ...hidden.map((entry) => path.join(root, entry)),
        ...trackedInside,
      ]),
    ];
    if (found.length === 0) return null;
    return {
      members: yield* Effect.forEach(found, (folder) =>
        remoteUrl(folder).pipe(
          Effect.map((url) => ({
            path: path.relative(root, folder).split(path.sep).join("/"),
            remoteUrl: url,
          })),
        ),
      ),
    };
  });

  const cache = yield* Cache.makeWith<string, ProjectMultiRepo | null>(describe, {
    capacity: CACHE_CAPACITY,
    timeToLive: (exit) => (Exit.isSuccess(exit) ? CACHE_TTL : Duration.zero),
  });

  // Untraced because almost every call is a cache hit.
  const resolve: ProjectMultiRepoResolver["Service"]["resolve"] = Effect.fnUntraced(
    function* (workspaceRoot, options) {
      if (options?.refresh) yield* Cache.invalidate(cache, workspaceRoot);
      return yield* Cache.get(cache, workspaceRoot);
    },
  );

  return ProjectMultiRepoResolver.of({
    resolve,
    invalidate: Effect.fn("ProjectMultiRepoResolver.invalidate")((root) =>
      Cache.invalidate(cache, root),
    ),
  });
});

export const layer = Layer.effect(ProjectMultiRepoResolver, make);
