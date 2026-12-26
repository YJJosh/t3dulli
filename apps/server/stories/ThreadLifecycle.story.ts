import { assert, describe, it } from "@effect/vitest";
import {
  EnvironmentId,
  NodeId,
  ScheduledTaskId,
  type ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { projectThreadAwarenessV2 } from "@t3tools/shared/agentAwareness";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import { threadShellFromProjection } from "../src/orchestration-v2/ProjectionStore.ts";
import { Provider, Story, Thread } from "../testkit/story/Story.ts";

describe("Spec: Thread Lifecycle (Settle and Archive)", () => {
  it.effect("rejects settling and expectedEmpty metadata claims while a run is active", () => {
    const story = Story.make({ name: "lifecycle-active-settle" });
    const t1 = Thread.ref("active-settle");
    return story(
      Story.when(Thread.create(t1)),
      Story.when(Thread.settle(t1)),
      Story.when(Thread.send(t1, "keep running")),
      Story.turnStarts(t1, "keep running"),

      Story.when(
        Thread.updateMetadata(t1, { worktreePath: "/tmp/reassigned", expectedEmpty: true }),
      ),
      Story.rejected("OrchestratorDispatchError", /is no longer empty/),

      Story.when(Thread.settle(t1)),
      Story.rejected("OrchestratorDispatchError", /is still running\. Stop it before settling/),
      Story.projection(t1, (p) => {
        assert.isNull(p.thread.settledOverride);
        assert.isNull(p.thread.settledAt);
        assert.isNotNull(p.thread.unsettledAt);
      }),
      Story.emit(Provider.turnCompleted(t1)),
    );
  });

  it.effect.each([
    { name: "a native subagent", work: "subagent" as const, settles: false },
    { name: "an awaited background command", work: "awaited-command" as const, settles: false },
    { name: "an unmarked background command", work: "command" as const, settles: true },
    { name: "a task delegated to another thread", work: "delegated" as const, settles: true },
  ])("settling a completed turn with $name running settles: $settles", ({ work, settles }) => {
    const story = Story.make({ name: `lifecycle-settle-bg-${work}` });
    const t1 = Thread.ref(`settle-bg-${work}`);
    const child = Thread.ref(`settle-bg-child-${work}`);
    return story(
      Story.runningTurn(t1, "start background work"),
      ...(work === "subagent"
        ? [
            Story.emit(
              Provider.turnItem(t1, {
                id: "native-subagent",
                type: "subagent",
                status: "running",
                subagentId: NodeId.make("node:settle-bg-subagent"),
                origin: "provider_native",
                driver: ProviderDriverKind.make("codex"),
                providerInstanceId: ProviderInstanceId.make("codex"),
                childThreadId: null,
                prompt: "Review the change",
                result: null,
              }),
            ),
            Story.emit(Provider.turnCompleted(t1, { childTurnsContinue: true })),
          ]
        : work === "delegated"
          ? [
              Story.when(Thread.delegate(t1, "delegated work", { as: child })),
              Story.call(Provider.startTurn, { threadId: child, text: /delegated work/ }),
              Story.succeed(Provider.startTurn),
              Story.emit(Provider.turnRunning(child)),
              Story.emit(Provider.turnCompleted(t1)),
            ]
          : [
              Story.emit(
                Provider.backgroundTasks(t1, [
                  {
                    taskId: "bg-cmd",
                    kind: "command",
                    ...(work === "awaited-command" ? { awaited: true } : {}),
                  },
                ]),
              ),
              Story.emit(Provider.turnCompleted(t1)),
            ]),

      Story.when(Thread.settle(t1)),
      ...(settles
        ? [
            Story.call(Provider.unloadThread, { threadId: t1 }),
            Story.succeed(Provider.unloadThread),
            Story.projection(t1, (p) => {
              assert.equal(p.thread.settledOverride, "settled");
            }),
          ]
        : [
            Story.rejected(
              "OrchestratorDispatchError",
              /still running background agents or commands/,
            ),
            Story.projection(t1, (p) => {
              assert.isNull(p.thread.settledOverride);
            }),
          ]),
      ...(work === "delegated"
        ? [
            Story.emit(Provider.turnCompleted(child)),
            Story.call(Provider.startTurn, { threadId: t1 }),
            Story.succeed(Provider.startTurn),
            Story.emit(Provider.turnRunning(t1)),
            Story.emit(Provider.turnCompleted(t1)),
          ]
        : []),
    );
  });

  it.effect("refuses to move a thread to another folder while background work runs", () => {
    const story = Story.make({
      name: "lifecycle-move-background-work",
      providers: {
        codex: {
          driver: "codex",
          capabilities: { sessions: { supportsMultipleProviderThreadsPerSession: false } },
          hasPendingBackgroundWork: Effect.succeed(true),
        },
      },
    });
    const t1 = Thread.ref("move-with-background-work");
    return story(
      Story.runningTurn(t1, "start a background command"),
      Story.emit(Provider.turnCompleted(t1)),
      Story.when(Thread.updateMetadata(t1, { branch: "feature", worktreePath: "/tmp/feature" })),
      Story.rejected("OrchestratorDispatchError", /still running background agents or commands/),
      Story.projection(t1, (p) => {
        assert.isNull(p.thread.worktreePath);
      }),
    );
  });

  it.effect("unsettles a settled native child when the parent resumes its task", () => {
    const story = Story.make({ name: "lifecycle-native-child-resume" });
    const parent = Thread.ref("native-resume-parent");
    const child = Thread.ref("native-resume-child");
    return story(
      Story.runningTurn(parent, "spawn a subagent"),
      Story.emit(Provider.nativeChild(parent, { child, status: "running" })),
      Story.emit(Provider.nativeChild(parent, { child, status: "completed", result: "done" })),
      Story.emit(Provider.turnCompleted(parent)),
      Story.when(Thread.settle(child)),
      Story.projection(child, (p) => {
        assert.equal(p.thread.settledOverride, "settled");
      }),

      // Claude's SendMessage continues the same native task on a later parent turn.
      Story.when(Thread.send(parent, "continue that subagent")),
      Story.turnStarts(parent, "continue that subagent"),
      Story.emit(Provider.nativeChild(parent, { child, status: "running" })),
      Story.projection(child, (p) => {
        assert.isNull(p.thread.settledOverride);
        assert.isNull(p.thread.settledAt);
        // The child has no runs, so its shell presents the runless work as its activity.
        assert.lengthOf(p.runs, 0);
        assert.equal(threadShellFromProjection(p).activityRunStatus, "running");
      }),
      Story.shell(child, (shell, index) => {
        assert.isNull(shell.latestRunId);
        assert.equal(shell.activityRunStatus, "running");
        assert.isNotNull(shell.activityRunStartedAt);
        // Snapshots that omit idle subagents keep it.
        assert.isTrue(index?.mayBeLive);
      }),

      Story.emit(Provider.nativeChild(parent, { child, status: "completed", result: "again" })),
      Story.projection(child, (p) => {
        assert.isNull(threadShellFromProjection(p).activityRunStatus);
      }),
      Story.shell(child, (shell) => {
        assert.isNull(shell.activityRunStatus);
        assert.isNull(shell.activityRunStartedAt);
      }),
    );
  });

  it.effect("settles past held automatic messages but preserves a held user queue", () => {
    const story = Story.make({ name: "lifecycle-settle-held-queue" });
    const t1 = Thread.ref("settle-held");
    const sender = Thread.ref("settle-sender");
    return story(
      Story.runningTurn(t1, "active"),
      Story.when(
        Thread.queue(t1, "bg-wake", {
          createdBy: "agent",
          creationSource: "provider",
          notification: {
            source: { kind: "background_task" },
            outcome: "updated",
            summary: "Background activity updated",
          },
        }),
        Thread.queue(t1, "agent-msg", {
          createdBy: "agent",
          creationSource: "mcp",
          senderThreadId: sender,
        }),
        Thread.queue(t1, "scheduled-msg", {
          scheduledTaskId: ScheduledTaskId.make("schedule:settle"),
        }),
      ),
      Story.when(Thread.stop(t1)),
      Story.call(Provider.interruptTurn, { threadId: t1 }),
      Story.succeed(Provider.interruptTurn),
      Story.emit(Provider.turnInterrupted(t1)),

      // A stale expectedLatestRunId rejects settling; the latest run id settles and cancels held automatic runs.
      Story.when(Thread.settle(t1, { expectedLatestRunIndex: 0 })),
      Story.rejected("OrchestratorDispatchError", /received another run before settlement/),
      Story.when(Thread.settle(t1, { expectedLatestRunIndex: 3 })),
      Story.call(Provider.unloadThread, { threadId: t1 }),
      Story.succeed(Provider.unloadThread),
      Story.projection(t1, (p) => {
        assert.isNotNull(p.thread.settledAt);
        assert.isTrue(
          p.runs.every((run) => run.status === "interrupted" || run.status === "cancelled"),
        );
      }),

      // A held user message blocks settling and stays queued.
      Story.when(Thread.unsettle(t1)),
      Story.when(Thread.send(t1, "active-2")),
      Story.call(Provider.startTurn, { threadId: t1, text: /active-2/ }),
      Story.succeed(Provider.startTurn),
      Story.emit(Provider.turnRunning(t1)),
      Story.when(
        Thread.queue(t1, "user-queued"),
        Thread.queue(t1, "agent-queued-2", {
          createdBy: "agent",
          creationSource: "mcp",
          senderThreadId: sender,
        }),
      ),
      Story.when(Thread.stop(t1)),
      Story.call(Provider.interruptTurn, { threadId: t1 }),
      Story.succeed(Provider.interruptTurn),
      Story.emit(Provider.turnInterrupted(t1)),
      Story.when(Thread.settle(t1)),
      Story.rejected("OrchestratorDispatchError", /has a queued message/),
      Story.projection(t1, (p) => {
        assert.isNull(p.thread.settledAt);
        assert.lengthOf(
          p.runs.filter((run) => run.status === "queued"),
          2,
        );
      }),
    );
  });

  it.effect("rejects archiving an idle parent until its delegated child completes", () => {
    const story = Story.make({ name: "lifecycle-archive-delegated-parent" });
    const parent = Thread.ref("archive-parent");
    const child = Thread.ref("archive-child");
    return story(
      Story.runningTurn(parent, "delegate work"),
      Story.when(Thread.delegate(parent, "keep working", { as: child })),
      Story.call(Provider.startTurn, { threadId: child, text: /keep working/ }),
      Story.succeed(Provider.startTurn),
      Story.emit(Provider.turnRunning(child)),
      Story.emit(Provider.turnCompleted(parent)),

      Story.when(Thread.archive(parent)),
      Story.rejected("OrchestratorDispatchError", /has running delegated tasks/),
      Story.projection(parent, (p) => {
        assert.isNull(p.thread.archivedAt);
      }),

      Story.emit(Provider.assistantMessage(child, "Done")),
      Story.emit(Provider.turnCompleted(child)),
      Story.call(Provider.startTurn, { threadId: parent, text: /Done/ }),
      Story.succeed(Provider.startTurn),
      Story.emit(Provider.turnRunning(parent)),
      Story.emit(Provider.turnCompleted(parent)),
      Story.when(Thread.archive(parent)),
      Story.call(Provider.unloadThread, { threadId: parent }),
      Story.succeed(Provider.unloadThread),
      Story.projection(parent, (p) => {
        assert.isNotNull(p.thread.archivedAt);
      }),
    );
  });

  it.effect("keeps a finished thread working in its shell while a PR watch is active", () => {
    const story = Story.make({ name: "lifecycle-pr-watch-shell" });
    const t1 = Thread.ref("watched-pr");
    const environmentId = EnvironmentId.make("environment:watched-pr");
    return story(
      Story.runningTurn(t1, "babysit the PR"),
      Story.emit(Provider.assistantMessage(t1, "Watching CI")),
      Story.emit(Provider.turnCompleted(t1)),

      Story.when(Thread.watchPr(t1, 7)),
      Story.shell(t1, (shell) => {
        assert.deepEqual(shell.pendingBackgroundTasks, [
          {
            taskId: "pull-request-watch:github.com/pingdotgg/t3code#7",
            description: "Watching pull request #7",
            kind: "monitor",
            awaited: true,
          },
        ]);
        assert.equal(
          projectThreadAwarenessV2({ environmentId, project: { title: "Project" }, thread: shell })
            ?.phase,
          "running",
        );
      }),

      Story.when(Thread.unwatchPr(t1, 7)),
      Story.shell(t1, (shell) => {
        assert.deepEqual(shell.pendingBackgroundTasks, []);
        assert.equal(
          projectThreadAwarenessV2({ environmentId, project: { title: "Project" }, thread: shell })
            ?.phase,
          "completed",
        );
      }),
    );
  });

  it.effect(
    "dates completion at background-work release rather than the earlier root turn end",
    () => {
      const story = Story.make({ name: "lifecycle-held-completion" });
      const t1 = Thread.ref("held-completion");
      const environmentId = EnvironmentId.make("environment:held-completion");
      let turnCompletedAt: DateTime.Utc | null = null;
      return story(
        Story.runningTurn(t1, "watch the build"),
        Story.emit(
          Provider.backgroundTasks(t1, [{ taskId: "watch", kind: "monitor", awaited: true }]),
        ),
        Story.emit(Provider.turnCompleted(t1)),
        Story.projection(t1, (p) => {
          turnCompletedAt = p.runs[0]?.completedAt ?? null;
        }),
        Story.shell(t1, (shell) => {
          assert.equal(
            projectThreadAwarenessV2({
              environmentId,
              project: { title: "Project" },
              thread: shell,
            })?.phase,
            "running",
          );
        }),

        Story.advance("30 seconds"),
        Story.emit(Provider.backgroundTasks(t1, [])),
        Story.shell(t1, (shell) => {
          const awareness = projectThreadAwarenessV2({
            environmentId,
            project: { title: "Project" },
            thread: shell,
          });
          assert.equal(awareness?.phase, "completed");
          assert.isNotNull(turnCompletedAt);
          assert.isDefined(awareness?.updatedAt);
          assert.isTrue(
            DateTime.toEpochMillis(DateTime.makeUnsafe(awareness!.updatedAt)) >
              DateTime.toEpochMillis(turnCompletedAt!),
          );
        }),
      );
    },
  );

  it.effect("keeps visit and mark-unread updates out of thread updatedAt", () => {
    const story = Story.make({ name: "lifecycle-visit-updated-at" });
    const t1 = Thread.ref("visit-updated-at");
    let completedUpdatedAt: DateTime.Utc | null = null;
    return story(
      Story.runningTurn(t1, "finish a turn"),
      Story.emit(Provider.assistantMessage(t1, "Done")),
      Story.emit(Provider.turnCompleted(t1)),
      Story.shell(t1, (shell) => {
        completedUpdatedAt = shell.updatedAt;
      }),

      Story.advance("5 minutes"),
      Story.when(Thread.visit(t1)),
      Story.shell(t1, (shell) => {
        assert.isNotNull(shell.lastVisitedAt);
        assert.deepEqual(shell.updatedAt, completedUpdatedAt);
      }),

      Story.advance("5 minutes"),
      Story.when(Thread.markUnread(t1)),
      Story.shell(t1, (shell) => {
        assert.isNotNull(shell.lastVisitedAt);
        assert.isNotNull(completedUpdatedAt);
        assert.isTrue(
          DateTime.toEpochMillis(shell.lastVisitedAt!) <
            DateTime.toEpochMillis(completedUpdatedAt!),
        );
        assert.deepEqual(shell.updatedAt, completedUpdatedAt);
      }),
    );
  });

  it.effect(
    "exposes only interruptible active runs and clears stale rate limits once a later turn succeeds",
    () => {
      const story = Story.make({ name: "lifecycle-shell-active-and-limit" });
      const t1 = Thread.ref("shell-active-and-limit");
      return story(
        Story.runningTurn(t1, "hit rate limit"),
        Story.shell(t1, (shell) => {
          assert.isNotNull(shell.activeRunId);
        }),
        Story.emit(
          Provider.turnFailed(t1, {
            message: "Plan limit reached.",
            class: "usage_limit",
            resetInMs: 60_000,
          }),
        ),
        Story.shell(t1, (shell) => {
          assert.isNull(shell.activeRunId);
          assert.equal(shell.lastError, "Plan limit reached.");
          assert.equal(shell.lastErrorClass, "usage_limit");
          assert.isNotNull(shell.usageLimitResetAt ?? null);
        }),

        // A subsequent successful turn clears the failed-turn limit from the shell.
        Story.when(Thread.send(t1, "retry after limit")),
        Story.turnStarts(t1, "retry after limit"),
        Story.emit(Provider.assistantMessage(t1, "Recovered")),
        Story.emit(Provider.turnCompleted(t1)),
        Story.shell(t1, (shell) => {
          assert.isNull(shell.activeRunId);
          assert.isNull(shell.lastError ?? null);
          assert.isNull(shell.lastErrorClass ?? null);
          assert.isNull(shell.usageLimitResetAt ?? null);
        }),
      );
    },
  );
});

describe("Spec: How long a thread has been working", () => {
  const story = Story.make({ name: "work-clock" });
  const question = { id: "work-clock-question", question: "Which color?" };

  /** The thread's clock, from storage and from memory, in seconds since the story's first turn. */
  const clock = (threadId: ThreadId) => {
    let begunAt: DateTime.Utc | undefined;
    const since = (shell: OrchestrationV2ThreadShell) => {
      const at = shell.activityRunStartedAt ?? shell.heldWorkStartedAt ?? null;
      begunAt ??= at ?? undefined;
      return at === null || begunAt === undefined
        ? null
        : Math.round((DateTime.toEpochMillis(at) - DateTime.toEpochMillis(begunAt)) / 1000);
    };
    return (seconds: number | null) => [
      Story.shell(threadId, (shell) => assert.equal(since(shell), seconds)),
      Story.projection(threadId, (projection) =>
        assert.equal(since(threadShellFromProjection(projection)), seconds),
      ),
    ];
  };
  const longTurn = (threadId: ThreadId, since: ReturnType<typeof clock>) => [
    ...Story.runningTurn(threadId, "first"),
    ...since(0),
    Story.advance("10 minutes"),
  ];

  it.effect("counts from the message, however long the provider takes to start", () => {
    const slowStory = Story.make({
      name: "work-clock-slow-start",
      providers: { codex: { driver: "codex", scriptOpenSession: true } },
    });
    const t1 = Thread.ref("work-clock-slow");
    const since = clock(t1);
    return slowStory(
      Story.when(Thread.create(t1)),
      Story.when(Thread.send(t1, "first")),
      Story.call(Provider.openSession, { threadId: t1 }),
      ...since(0),
      Story.advance("30 seconds"),
      Story.succeed(Provider.openSession),
      Story.turnStarts(t1, "first"),
      ...since(0),
      Story.emit(Provider.turnCompleted(t1)),
      ...since(null),
    );
  });

  it.effect("keeps counting when the user steers or queues a message", () => {
    const t1 = Thread.ref("work-clock-steer");
    const since = clock(t1);
    return story(
      ...longTurn(t1, since),
      Story.when(Thread.steer(t1, "also this")),
      Story.call(Provider.steerTurn, { threadId: t1 }),
      Story.succeed(Provider.steerTurn),
      ...since(0),
      Story.when(Thread.queue(t1, "then that")),
      Story.advance("10 minutes"),
      Story.emit(Provider.turnCompleted(t1)),
      Story.turnStarts(t1, "then that"),
      ...since(0),
      Story.emit(Provider.turnCompleted(t1)),
      ...since(null),
    );
  });

  it.effect("keeps counting when the user answers a question that held the agent back", () => {
    const t1 = Thread.ref("work-clock-blocking");
    const since = clock(t1);
    return story(
      ...longTurn(t1, since),
      Story.emit(Provider.userInputRequest(t1, { id: question.id })),
      Story.advance("5 minutes"),
      Story.when(Thread.respond(t1, question.id, { answers: { [question.id]: "Blue" } })),
      Story.call(Provider.respondToRuntimeRequest),
      Story.succeed(Provider.respondToRuntimeRequest),
      ...since(0),
      Story.emit(Provider.turnCompleted(t1)),
      ...since(null),
    );
  });

  it.effect("keeps counting when the user answers a question the agent worked past", () => {
    const t1 = Thread.ref("work-clock-async");
    const since = clock(t1);
    const ask = Provider.userInputRequest(t1, { ...question, responseMode: "message" });
    const answer = Thread.respond(t1, question.id, { answers: { [question.id]: "Blue" } });
    return story(
      ...longTurn(t1, since),
      Story.emit(ask),
      // The agent has finished and only the answer moves the thread on.
      Story.emit(Provider.turnCompleted(t1)),
      Story.advance("5 minutes"),
      ...since(0),
      Story.when(answer),
      Story.turnStarts(t1, /Blue/),
      ...since(0),
      Story.emit(Provider.turnCompleted(t1)),
      ...since(null),
    );
  });

  it.effect("keeps counting through waits, wake-ups and messages sent while it waits", () => {
    const t1 = Thread.ref("work-clock-wake");
    const since = clock(t1);
    const watch = { taskId: "watch", kind: "monitor" as const, awaited: true as const };
    return story(
      ...longTurn(t1, since),
      Story.emit(Provider.backgroundTasks(t1, [watch])),
      Story.emit(Provider.turnCompleted(t1)),
      Story.advance("5 minutes"),
      ...since(0),
      Story.when(Thread.send(t1, "how is it going?")),
      Story.turnStarts(t1, "how is it going?"),
      ...since(0),
      // The wait is over before its wake-up arrives, so only the wake-up keeps the clock.
      Story.emit(Provider.backgroundTasks(t1, [])),
      Story.emit(Provider.turnCompleted(t1)),
      Story.advance("5 minutes"),
      ...since(null),
      Story.when(
        Thread.queue(t1, "wake", {
          createdBy: "agent",
          creationSource: "provider",
          notification: {
            source: { kind: "background_task" },
            outcome: "completed",
            summary: "Background activity completed",
          },
        }),
      ),
      Story.turnStarts(t1),
      ...since(0),
      Story.emit(Provider.turnCompleted(t1)),
      ...since(null),
    );
  });

  it.effect("keeps counting behind a message whose agent never started", () => {
    const claude = { instanceId: ProviderInstanceId.make("claude"), model: "claude-work-clock" };
    const codex = { instanceId: ProviderInstanceId.make("codex"), model: "codex-work-clock" };
    const twoAgents = Story.make({
      name: "work-clock-failed-start",
      defaultModel: claude,
      providers: {
        claude: { driver: "claudeAgent" },
        codex: { driver: "codex", scriptOpenSession: true },
      },
    });
    const t1 = Thread.ref("work-clock-failed-start");
    const since = clock(t1);
    const failToOpen = [
      Story.call(Provider.openSession, { threadId: t1 }),
      Story.fail(Provider.openSession, Provider.openSessionError("agent is missing")),
      Story.advance("1 minute"),
    ];
    return twoAgents(
      ...longTurn(t1, since),
      Story.emit(Provider.turnCompleted(t1)),
      Story.advance("1 hour"),
      Story.when(Thread.send(t1, "second", { modelSelection: codex })),
      Story.when(Thread.queue(t1, "third", { modelSelection: claude })),
      ...since(70 * 60),
      ...Array.from({ length: 5 }, () => failToOpen).flat(),
      Story.turnStarts(t1, /third/),
      ...since(70 * 60),
      Story.emit(Provider.turnCompleted(t1)),
    );
  });

  it.effect("starts again for a message a server restart parked before the agent had it", () => {
    const t1 = Thread.ref("work-clock-restart");
    const since = clock(t1);
    return story(
      Story.when(Thread.create(t1)),
      Story.when(Thread.send(t1, "first")),
      Story.call(Provider.startTurn, { threadId: t1, text: "first" }),
      ...since(0),
      Story.reconcile("startup"),
      Story.runs(t1, ["queued:held"]),
      Story.advance("1 hour"),
      Story.when(Thread.resumeQueue(t1)),
      Story.turnStarts(t1, "first"),
      ...since(60 * 60),
      Story.emit(Provider.turnCompleted(t1)),
    );
  });

  it.effect("starts again for a message to a thread that had finished or was stopped", () => {
    const t1 = Thread.ref("work-clock-rest");
    const since = clock(t1);
    const devServer = { taskId: "dev-server", kind: "command" as const };
    return story(
      ...longTurn(t1, since),
      // The dev server runs on, but nothing waits for it.
      Story.emit(Provider.backgroundTasks(t1, [devServer])),
      Story.emit(Provider.turnCompleted(t1)),
      Story.advance("10 minutes"),
      Story.when(Thread.send(t1, "second")),
      Story.turnStarts(t1, "second"),
      ...since(20 * 60),
      // A notice goes on with the work before it, but not with work that was stopped.
      Story.when(
        Thread.queue(t1, "notice", {
          createdBy: "agent",
          creationSource: "server",
          notification: {
            source: { kind: "background_task" },
            outcome: "completed",
            summary: "Background activity completed",
          },
        }),
      ),
      Story.when(Thread.queue(t1, "third")),
      Story.advance("10 minutes"),
      Story.when(Thread.stop(t1)),
      Story.turnInterrupts(t1),
      Story.advance("10 minutes"),
      Story.when(Thread.resumeQueue(t1)),
      Story.turnStarts(t1),
      ...since(40 * 60),
      Story.emit(Provider.turnCompleted(t1)),
      Story.turnStarts(t1, "third"),
      ...since(40 * 60),
      Story.emit(Provider.turnCompleted(t1)),
    );
  });

  it.effect("keeps counting when a queued message is sent now and skips a compaction", () => {
    const t1 = Thread.ref("work-clock-compaction");
    const since = clock(t1);
    return story(
      ...longTurn(t1, since),
      Story.when(Thread.queue(t1, "/compact")),
      Story.emit(Provider.turnCompleted(t1)),
      Story.call(Provider.compactThread, { threadId: t1, text: "/compact" }),
      Story.succeed(Provider.compactThread),
      Story.emit(Provider.turnRunning(t1)),
      ...since(0),
      Story.when(Thread.queue(t1, "now this")),
      Story.advance("5 minutes"),
      Story.when(Thread.promoteQueued(t1)),
      Story.turnInterrupts(t1),
      Story.turnStarts(t1, "now this"),
      ...since(0),
      Story.emit(Provider.turnCompleted(t1)),
      ...since(null),
    );
  });

  it.effect("keeps counting when a parked message is started while the thread waits", () => {
    const t1 = Thread.ref("work-clock-parked");
    const since = clock(t1);
    const watch = { taskId: "watch", kind: "monitor" as const, awaited: true as const };
    return story(
      ...longTurn(t1, since),
      Story.when(Thread.queue(t1, "parked")),
      Story.when(Thread.stop(t1)),
      Story.turnInterrupts(t1),
      // Only a message from a client releases what Stop parked.
      Story.when(Thread.send(t1, "second", { createdBy: "agent", creationSource: "mcp" })),
      Story.turnStarts(t1, /second/),
      ...since(10 * 60),
      Story.emit(Provider.backgroundTasks(t1, [watch])),
      Story.emit(Provider.turnCompleted(t1)),
      Story.advance("5 minutes"),
      ...since(10 * 60),
      Story.when(Thread.startQueued(t1)),
      Story.turnStarts(t1, "parked"),
      ...since(10 * 60),
      Story.emit(Provider.turnCompleted(t1)),
      ...since(10 * 60),
    );
  });

  it.effect("counts repeated wait calls for one thread as one wait", () => {
    const t1 = Thread.ref("work-clock-thread-wait");
    const waitFor = (id: string, threadId: string, status: "completed" | "running") =>
      Provider.turnItem(t1, {
        type: "dynamic_tool",
        id,
        toolName: "mcp__t3-code__t3_thread_wait",
        input: { threadId },
        status,
      });
    const waits = (seconds: number) => {
      const check = (shell: OrchestrationV2ThreadShell) =>
        assert.deepEqual(
          [
            shell.blockedOnThreadWait,
            DateTime.toEpochMillis(shell.threadWaitStartedAt!) -
              DateTime.toEpochMillis(shell.activityRunStartedAt!),
          ],
          [true, seconds * 1000],
        );
      return [
        Story.shell(t1, check),
        Story.projection(t1, (projection) => check(threadShellFromProjection(projection))),
      ];
    };
    return story(
      Story.runningTurn(t1, "first"),
      Story.emit(waitFor("before-work", "child", "completed")),
      Story.emit(Provider.commandItem(t1, { id: "work", command: "ls", status: "completed" })),
      Story.advance("1 minute"),
      // More calls than storage reads back at once, taking turns between two threads.
      ...Array.from({ length: 25 }, (_, index) => [
        Story.emit(waitFor(`wait-${index}`, index % 2 === 0 ? "child" : "other", "completed")),
        Story.advance("45 seconds"),
      ]).flat(),
      Story.emit(waitFor("child-now", "child", "running")),
      ...waits(60),
      Story.emit(waitFor("child-now", "child", "completed")),
      Story.emit(waitFor("new-now", "new", "running")),
      ...waits(60 + 25 * 45),
      Story.emit(waitFor("new-now", "new", "completed")),
      Story.emit(Provider.turnCompleted(t1)),
    );
  });
});
