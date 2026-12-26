import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { DEFAULT_THREAD_COLORS, DEFAULT_THREAD_LIGHTS } from "@t3tools/contracts/settings";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  indexThreadManagers,
  managerCanAnswer,
  resolveShownThreadLight,
  resolveThreadColor,
  resolveThreadGroupColor,
  resolveThreadKind,
  resolveThreadLight,
  type ThreadLightInput,
} from "./threadLight.ts";
import { resolveThreadTimes } from "./threadTimes.ts";

const environmentId = EnvironmentId.make("env");

function thread(overrides: Record<string, unknown> = {}) {
  return {
    environmentId,
    id: ThreadId.make("thread"),
    archivedAt: null,
    settledOverride: null,
    runtime: { status: "running" },
    latestRun: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    source: { createdBy: "user" },
    ...overrides,
  } as unknown as ThreadLightInput & Parameters<typeof resolveThreadKind>[0];
}

const asks = (request: Record<string, unknown>, overrides: Record<string, unknown> = {}) =>
  thread({
    hasPendingUserInput: true,
    source: { createdBy: "user", pendingRuntimeRequest: { kind: "user_input", ...request } },
    ...overrides,
  });

describe("resolveThreadLight", () => {
  const alone = { managerCanAnswer: false };

  it("is red whenever the agent has stopped for the user, and yellow only while it goes on", () => {
    expect(resolveThreadLight(thread(), alone)).toBe("working");
    expect(resolveThreadLight(asks({ blocking: false }), alone)).toBe("asking");
    expect(resolveThreadLight(asks({ blocking: true }), alone)).toBe("blocked");
    expect(
      resolveThreadLight(asks({ blocking: false }, { runtime: { status: "idle" } }), alone),
    ).toBe("blocked");
    expect(resolveThreadLight(thread({ hasPendingApprovals: true }), alone)).toBe("blocked");
  });

  it("waits on a finished plan only while the thread is still in plan mode", () => {
    const planned = { runtime: null, hasActionableProposedPlan: true };
    expect(resolveThreadLight(thread({ ...planned, interactionMode: "plan" }), alone)).toBe(
      "blocked",
    );
    expect(resolveThreadLight(thread({ ...planned, interactionMode: "default" }), alone)).toBe(
      "idle",
    );
  });

  it("leaves a question to a manager at work, but never an approval or a user-only request", () => {
    const managed = { managerCanAnswer: true };
    expect(resolveThreadLight(asks({ blocking: true }), managed)).toBe("working");
    expect(resolveThreadLight(asks({ blocking: true, userOnly: true }), managed)).toBe("blocked");
    expect(resolveThreadLight(thread({ hasPendingApprovals: true }), managed)).toBe("blocked");
  });
});

describe("resolveThreadTimes", () => {
  const [began, asked, stopped] = [
    "2026-01-01T10:00:00.000Z",
    "2026-01-01T10:20:00.000Z",
    "2026-01-01T10:30:00.000Z",
  ] as const;
  const at = (value: string) => DateTime.makeUnsafe(value);
  const running = { status: "running", activityStartedAt: began };
  const ended = {
    runtime: { status: "idle", activityStartedAt: null },
    latestRun: { completedAt: stopped },
  };
  const question = (blocking: boolean) => ({
    hasPendingUserInput: true,
    source: {
      heldWorkStartedAt: at(began),
      pendingRuntimeRequest: { kind: "user_input", blocking, createdAt: at(asked) },
    },
  });

  it("keeps the start of the work apart from the start of the wait", () => {
    const times = (overrides: Record<string, unknown>) => resolveThreadTimes(thread(overrides));
    expect(times({ runtime: running })).toEqual({ workingSince: began, waitingSince: null });
    expect(
      times({
        runtime: running,
        blockedOnThreadWait: true,
        source: { threadWaitStartedAt: at(asked) },
      }),
    ).toEqual({ workingSince: began, waitingSince: asked });
    expect(times({ ...ended, source: { heldWorkStartedAt: at(began) } })).toEqual({
      workingSince: began,
      waitingSince: stopped,
    });
    expect(times({ runtime: running, ...question(true) })).toEqual({
      workingSince: began,
      waitingSince: asked,
    });
    // The agent works past an async question, so its wait starts when the agent stops.
    expect(times({ runtime: running, ...question(false) }).waitingSince).toBeNull();
    expect(times({ ...ended, ...question(false) }).waitingSince).toBe(stopped);
  });

  it("gives an older server's waiting thread no start, and a finished one no times", () => {
    expect(resolveThreadTimes(thread(ended))).toEqual({
      workingSince: null,
      waitingSince: stopped,
    });
    expect(resolveThreadTimes(thread({ ...ended, runtime: { status: "completed" } }))).toEqual({
      workingSince: null,
      waitingSince: null,
    });
  });
});

it("stops counting a thread as managed once the user takes it over", () => {
  const manager = thread({ id: ThreadId.make("manager") });
  const managedBy = { threadId: ThreadId.make("manager") };
  const child = thread({ source: { createdBy: "agent", role: { managedBy } } });
  const taken = thread({ source: { createdBy: "agent", role: { managedBy, takenOver: true } } });

  const managers = indexThreadManagers([manager, child] as never);
  expect(resolveThreadKind(manager, managers)).toBe("manager");
  expect(resolveThreadKind(child, managers)).toBe("managed");
  expect(managerCanAnswer(child, managers)).toBe(true);

  const stopped = thread({ id: ThreadId.make("manager"), hasPendingApprovals: true });
  expect(managerCanAnswer(child, indexThreadManagers([stopped, child] as never))).toBe(false);

  const after = indexThreadManagers([manager, taken] as never);
  expect(resolveThreadKind(manager, after)).toBe("own");
  expect(resolveThreadKind(taken, after)).toBe("own");
  expect(managerCanAnswer(taken, after)).toBe(false);
});

it("colors a closed group by its manager, else by the user's own threads", () => {
  const manager = thread({ id: ThreadId.make("manager") });
  const role = { managedBy: { threadId: ThreadId.make("manager") } };
  const managed = thread({ id: ThreadId.make("managed"), source: { createdBy: "agent", role } });
  const own = thread({ id: ThreadId.make("own") });
  const managers = indexThreadManagers([manager, managed, own] as never);
  expect(
    resolveThreadGroupColor([managed, own, manager], managers, () => DEFAULT_THREAD_COLORS)?.id,
  ).toBe("manager");
  expect(resolveThreadGroupColor([managed, own], managers, () => DEFAULT_THREAD_COLORS)?.id).toBe(
    "own",
  );
  expect(resolveThreadGroupColor([managed], managers, () => DEFAULT_THREAD_COLORS)?.id).toBe(
    "managed",
  );
});

it("shows a built-in color put on a thread without giving it a manager", () => {
  const at = "2026-01-01T10:00:00.000Z";
  const looks = (id: string) => thread({ source: { role: { color: { id, by: "agent", at } } } });
  const managers = indexThreadManagers([looks("managed")] as never);
  expect(managers.managing.size).toBe(0);
  for (const id of ["managed", "quick"])
    expect(resolveThreadColor(looks(id), managers, DEFAULT_THREAD_COLORS)?.id).toBe(id);
  expect(managerCanAnswer(looks("managed"), managers)).toBe(false);
});

describe("the user's own colors and lights", () => {
  const custom = { name: "Review", color: "pink", description: "Ready to review" } as const;
  const lights = [...DEFAULT_THREAD_LIGHTS, { ...custom, id: "custom-light" }];
  const marked = (by: "user" | "agent", at: string, id = "custom-light") => ({
    ...thread(),
    latestRun: { startedAt: "2026-01-01T10:00:00.000Z" } as ThreadLightInput["latestRun"],
    source: { role: { light: { id, by, at } } },
  });
  const during = "2026-01-01T10:05:00.000Z";
  const before = "2026-01-01T09:00:00.000Z";
  const shown = (
    ...[mark, light]: [ReturnType<typeof marked>, Parameters<typeof resolveShownThreadLight>[1]]
  ) => resolveShownThreadLight(mark, light, lights)?.id;

  it("never let a light hide that a thread needs the user or has failed", () => {
    for (const light of ["blocked", "asking", "failed", "offline"] as const)
      expect(shown(marked("user", during), light)).toBe(light);
    expect(shown(marked("agent", during), "working")).toBe("custom-light");
    expect(shown(marked("user", before), "working")).toBe("working");
  });

  it("end an agent's light with the next run, but keep the user's", () => {
    expect(shown(marked("agent", during), "done")).toBe("custom-light");
    expect(shown(marked("agent", before), "done")).toBe("done");
    expect(shown(marked("user", before), "idle")).toBe("custom-light");
  });

  it("fall back to the automatic ones once removed from the settings", () => {
    expect(shown(marked("user", during, "gone"), "done")).toBe("done");
    const managers = indexThreadManagers([]);
    const at = during;
    const colored = thread({ source: { role: { color: { id: "custom-color", by: "user", at } } } });
    const colors = [...DEFAULT_THREAD_COLORS, { ...custom, id: "custom-color" }];
    expect(resolveThreadColor(colored, managers, colors)?.id).toBe("custom-color");
    expect(resolveThreadColor(colored, managers, DEFAULT_THREAD_COLORS)?.id).toBe("own");
    const builtIn = thread({ source: { role: { color: { id: "managed", by: "agent", at } } } });
    const withoutManaged = colors.filter(({ id }) => id !== "managed");
    expect(resolveThreadColor(builtIn, managers, colors)?.id).toBe("managed");
    expect(resolveThreadColor(builtIn, managers, withoutManaged)?.id).toBe("own");
    // Members that share no color give the group the one for its kind.
    const quick = thread({ source: { createdBy: "user", role: { quickQuestion: true } } });
    expect(resolveThreadGroupColor([colored, quick], managers, () => colors)?.id).toBe("own");
    expect(resolveThreadGroupColor([builtIn, quick], managers, () => withoutManaged)?.id).toBe(
      "own",
    );
    // A machine with colors off takes nothing from a group that others color.
    const elsewhere = thread({ environmentId: EnvironmentId.make("colors-off") });
    const colorsFor = (id: EnvironmentId) => (id === environmentId ? colors : []);
    expect(resolveThreadGroupColor([elsewhere, thread()], managers, colorsFor)?.id).toBe("own");
    expect(resolveThreadColor(colored, managers, [])).toBeNull();
  });
});

it("keeps a thread moved from a linked machine the user's own", () => {
  const linkOrigin = { sessionId: "session" };
  const source = (id: string) => ({ id, createdBy: "agent", linkOrigin });
  const managers = indexThreadManagers([]);
  const launched = thread({ source: source("thread:launched") });
  const moved = thread({ source: source("thread:import:moved") });
  expect(resolveThreadKind(launched, managers)).toBe("managed");
  expect(resolveThreadKind(moved, managers)).toBe("own");
});
