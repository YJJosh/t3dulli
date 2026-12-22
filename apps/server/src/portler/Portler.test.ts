// oxlint-disable effecttsgo/node-builtin-import -- a fake portler needs an executable file on PATH.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";

import * as Portler from "./Portler.ts";

const service = (name: string, over: object = {}) => ({
  name,
  status: "running",
  port: 4000,
  url: "http://localhost:4000",
  share: null,
  runMode: "local",
  prod: false,
  setup: true,
  volumeSet: null,
  image: null,
  ...over,
});

describe("shareCommand", () => {
  it("starts the same services the same way on the new network", () => {
    assert.deepEqual(
      Result.getOrThrow(
        Portler.shareCommand(
          [
            service("web", { runMode: "docker", setup: false }),
            service("db", { runMode: "docker", volumeSet: "demo", image: "postgres:17" }),
          ],
          "tailscale",
        ),
      ),
      // prettier-ignore
      ["up", "docker", "-d", "--share", "tailscale", "--volume-set", "demo", "--no-setup",
        "--image", "db=postgres:17", "web", "db"],
    );
  });

  it.each([
    ["nothing-running", []],
    ["production", [service("web", { prod: true })]],
    ["mixed-volume-sets", [service("a", { volumeSet: "x" }), service("b", { volumeSet: "y" })]],
  ] as const)("refuses before anything is stopped: %s", (reason, running) => {
    const result = Portler.shareCommand(running, "tailscale");
    assert.equal(Result.isFailure(result) ? result.failure.reason : null, reason);
  });
});

it.live("stops only what runs in the removed checkout, not in workspaces made inside it", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const root = yield* fileSystem.realPath(yield* fileSystem.makeTempDirectoryScoped());
    const checkout = NodePath.join(root, "shop");
    const dirs = {
      own: checkout,
      nested: NodePath.join(checkout, "apps/api"),
      workspace: NodePath.join(checkout, ".workspaces/feature"),
      sibling: NodePath.join(root, "shop-copy"),
    };
    const project = (dir: string, status: string, starting = false) => ({
      name: "shop",
      dir,
      starting,
      folder: "present",
      checkout: { name: null, dir: checkout, project: "shop", main: checkout },
      config: { error: null },
      projectUrl: null,
      services: [service("web", { status })],
    });
    const list = {
      projects: [
        project(dirs.own, "running"),
        project(dirs.nested, "stopped", true),
        project(dirs.workspace, "running"),
        project(dirs.sibling, "running"),
      ],
    };
    const bin = NodePath.join(root, "bin");
    const downs = NodePath.join(root, "downs.log");
    yield* Effect.promise(async () => {
      for (const dir of [bin, ...Object.values(dirs)])
        await NodeFSP.mkdir(dir, { recursive: true });
      await NodeFSP.writeFile(NodePath.join(root, "list.json"), JSON.stringify(list));
      await NodeFSP.writeFile(
        NodePath.join(bin, "portler"),
        `#!/bin/sh\nif [ "$1" = ps ]; then cat "${root}/list.json"; else echo "$* $(pwd -P)$T3CODE_HOME" >> "${downs}"; test ! -e stuck; fi\n`,
        { mode: 0o755 },
      );
    });
    yield* Effect.gen(function* () {
      const portler = yield* Portler.Portler;
      assert.isTrue(yield* portler.runsIn(checkout));
      assert.isTrue(yield* portler.runsIn(dirs.nested));
      // Started after the list was read for a view, in a cluster that plain `down` leaves alone.
      list.projects[1]!.services = [service("web", { runMode: "k8s" })];
      yield* fileSystem.writeFileString(NodePath.join(root, "list.json"), JSON.stringify(list));
      yield* portler.stopIn(checkout);
      const log = yield* fileSystem.readFileString(downs);
      assert.deepEqual(log.trim().split("\n"), [`down ${dirs.own}`, `down k8s ${dirs.nested}`]);

      yield* fileSystem.writeFileString(NodePath.join(checkout, "stuck"), "");
      assert.isTrue(Result.isFailure(yield* portler.stopIn(checkout).pipe(Effect.result)));

      // Docker is off: a container's state is unknown, which must not keep the folder forever.
      list.projects = [project(dirs.own, "unknown")];
      yield* fileSystem.writeFileString(NodePath.join(root, "list.json"), JSON.stringify(list));
      yield* portler.stopIn(checkout);
      assert.isTrue(yield* portler.runsIn(checkout));
    }).pipe(
      Effect.provide(Portler.layer),
      Effect.provideService(HostProcess.Environment, {
        PATH: `${bin}:/usr/bin:/bin`,
        T3CODE_HOME: "/t3-home",
      }),
      Effect.provideService(HostProcess.HomeDirectory, root),
    );
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer))),
);
