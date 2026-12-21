import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  indexThreadManagers,
  managerCanAnswer,
  resolveThreadGroupKind,
  resolveThreadKind,
  resolveThreadLight,
  type ThreadLightInput,
} from "./threadLight.ts";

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
  expect(resolveThreadGroupKind([managed, own, manager], managers)).toBe("manager");
  expect(resolveThreadGroupKind([managed, own], managers)).toBe("own");
  expect(resolveThreadGroupKind([managed], managers)).toBe("managed");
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
