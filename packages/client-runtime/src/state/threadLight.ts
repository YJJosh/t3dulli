import {
  type EnvironmentId,
  isThreadKind,
  type OrchestrationV2ThreadMark,
  type OrchestrationV2ThreadRole,
  threadIsManaged,
  type ThreadKind,
  type ThreadMarkSetting,
} from "@t3tools/contracts";

import { scopedThreadKey, scopeThreadRef } from "../environment/scoped.ts";
import { threadRuntimeIsActive, type EnvironmentThreadShell } from "./models.ts";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
  type ThreadListRowStatusInput,
} from "./threadStatus.ts";

/**
 * The one light a thread row shows. `blocked` always means the agent has stopped until the user
 * acts; a failure has its own light, since nothing waits for an answer.
 */
const THREAD_LIGHTS = [
  "blocked",
  "asking",
  "working",
  "done",
  "failed",
  "offline",
  "idle",
] as const;
export type ThreadLight = (typeof THREAD_LIGHTS)[number];

export const isThreadLight = (value: string): value is ThreadLight =>
  THREAD_LIGHTS.some((light) => light === value);

type ManagedThreadInput = Pick<
  EnvironmentThreadShell,
  "environmentId" | "id" | "archivedAt" | "settledOverride" | "runtime"
> & {
  readonly source: Parameters<typeof threadIsManaged>[0];
};

const threadKey = (thread: Pick<EnvironmentThreadShell, "environmentId" | "id">) =>
  scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));

function managerKey(
  thread: Pick<EnvironmentThreadShell, "environmentId">,
  managedBy: NonNullable<OrchestrationV2ThreadRole["managedBy"]>,
) {
  return scopedThreadKey(
    scopeThreadRef(managedBy.environmentId ?? thread.environmentId, managedBy.threadId),
  );
}

export interface ThreadManagers {
  /** Threads with at least one open thread they still manage. */
  readonly managing: ReadonlySet<string>;
  /** Managers at work now and not stopped themselves, so they can answer what their threads ask. */
  readonly busy: ReadonlySet<string>;
}

export function indexThreadManagers(
  threads: ReadonlyArray<ManagedThreadInput & ThreadLightInput>,
): ThreadManagers {
  const managing = new Set<string>();
  for (const thread of threads) {
    const managedBy = thread.source.role?.managedBy;
    if (
      managedBy !== undefined &&
      threadIsManaged(thread.source) &&
      thread.archivedAt === null &&
      thread.settledOverride !== "settled"
    ) {
      managing.add(managerKey(thread, managedBy));
    }
  }
  const busy = new Set<string>();
  if (managing.size > 0) {
    for (const thread of threads) {
      const key = threadKey(thread);
      if (!managing.has(key) || !threadRuntimeIsActive(thread.runtime)) continue;
      const light = resolveThreadLight(thread, { managerCanAnswer: false });
      if (light === "working" || light === "asking") busy.add(key);
    }
  }
  return { managing, busy };
}

/** The kind put on a thread by hand or by an agent, if any. */
export function chosenThreadKind(source: {
  readonly role?: OrchestrationV2ThreadRole | undefined;
}): ThreadKind | null {
  const color = source.role?.color?.id;
  if (color !== undefined && isThreadKind(color)) return color;
  return source.role?.quickQuestion === true ? "quick" : null;
}

/** What a thread shows as. `threadIsManaged` alone decides who answers its questions. */
export function resolveThreadKind(
  thread: Pick<ManagedThreadInput, "environmentId" | "id" | "source">,
  managers: ThreadManagers,
): ThreadKind {
  return chosenThreadKind(thread.source) ?? automaticThreadKind(thread, managers);
}

function automaticThreadKind(
  thread: Pick<ManagedThreadInput, "environmentId" | "id" | "source">,
  managers: ThreadManagers,
): ThreadKind {
  if (thread.source.role?.quickQuestion === true) return "quick";
  if (threadIsManaged(thread.source)) return "managed";
  return managers.managing.has(threadKey(thread)) ? "manager" : "own";
}

// A group reads as its manager's work, else as the user's own before anyone else's.
const GROUP_KIND_ORDER: ReadonlyArray<ThreadKind> = ["manager", "own", "managed", "quick"];

/** The kind a collapsed group shows for all its threads. */
export function resolveThreadGroupKind(
  members: ReadonlyArray<Pick<ManagedThreadInput, "environmentId" | "id" | "source">>,
  managers: ThreadManagers,
): ThreadKind {
  const kinds = new Set(members.map((thread) => resolveThreadKind(thread, managers)));
  return GROUP_KIND_ORDER.find((kind) => kinds.has(kind)) ?? "own";
}

export function managerCanAnswer(
  thread: Pick<ManagedThreadInput, "environmentId" | "source">,
  managers: ThreadManagers,
): boolean {
  const managedBy = thread.source.role?.managedBy;
  return (
    managedBy !== undefined &&
    threadIsManaged(thread.source) &&
    managers.busy.has(managerKey(thread, managedBy))
  );
}

export type ThreadLightInput = ThreadListRowStatusInput &
  Pick<EnvironmentThreadShell, "hasActionableProposedPlan" | "interactionMode">;

/** A plan stays actionable on the server after the user moves on to another mode. */
export const planAwaitsUser = (
  thread: Pick<ThreadLightInput, "hasActionableProposedPlan" | "interactionMode">,
): boolean => thread.hasActionableProposedPlan && thread.interactionMode === "plan";

export function resolveThreadLight(
  thread: ThreadLightInput,
  options: { readonly managerCanAnswer: boolean },
): ThreadLight {
  const status = resolveThreadListRowStatus(thread);
  // An async question holds nothing back, but once the run has ended only its answer moves on.
  const worksOn = threadRuntimeIsActive(thread.runtime) && thread.blockedOnThreadWait !== true;
  switch (status) {
    case "approval":
      return !thread.hasPendingApprovals && worksOn ? "asking" : "blocked";
    case "input": {
      const request = thread.source?.pendingRuntimeRequest;
      if (request?.kind !== "user_input") return worksOn ? "asking" : "blocked";
      if (options.managerCanAnswer && request.userOnly !== true) return "working";
      return request.blocking === false && worksOn ? "asking" : "blocked";
    }
    case "action":
    case "request":
      return worksOn ? "asking" : "blocked";
    case "preparing":
    case "working":
    case "waiting":
      return "working";
    case "connecting":
    case "reconnecting":
    case "offline":
      return "offline";
    case "failed":
    case "limited":
      return "failed";
    case "ready":
      if (planAwaitsUser(thread)) return "blocked";
      return hasUnseenCompletion(thread) ? "done" : "idle";
  }
}

/** Requests waiting on the user, for the number in the light. */
export const threadWaitingCount = (thread: Pick<ThreadListRowStatusInput, "source">): number =>
  thread.source?.pendingRuntimeRequest?.waitingCount ?? 1;

/** The user's color for a thread: the one put on it while it is in the list, else the automatic one. */
export function resolveThreadColor(
  thread: Pick<ManagedThreadInput, "environmentId" | "id" | "source">,
  managers: ThreadManagers,
  colors: ReadonlyArray<ThreadMarkSetting>,
): ThreadMarkSetting | null {
  const byId = (id: string | undefined) => colors.find((color) => color.id === id);
  return byId(thread.source.role?.color?.id) ?? byId(automaticThreadKind(thread, managers)) ?? null;
}

/** A collapsed group shows a color its threads share, else the one for the group's kind. */
export function resolveThreadGroupColor(
  members: ReadonlyArray<Pick<ManagedThreadInput, "environmentId" | "id" | "source">>,
  managers: ThreadManagers,
  colorsFor: (environmentId: EnvironmentId) => ReadonlyArray<ThreadMarkSetting>,
): ThreadMarkSetting | null {
  const colors = members.map((thread) =>
    resolveThreadColor(thread, managers, colorsFor(thread.environmentId)),
  );
  const [first] = colors;
  if (first && colors.every((color) => color?.id === first.id)) return first;
  const kind = resolveThreadGroupKind(members, managers);
  // A member's machine can have colors off, or no color for this kind.
  for (const thread of members) {
    if (resolveThreadKind(thread, managers) !== kind) continue;
    const color = colorsFor(thread.environmentId).find((candidate) => candidate.id === kind);
    if (color) return color;
  }
  return null;
}

/** True for what the user must always see: no light of their own hides it, nor does removing its light. */
export const lightMustShow = (light: ThreadLight): boolean =>
  light !== "working" && light !== "done" && light !== "idle";

interface ThreadWithLightMark extends Pick<ThreadLightInput, "latestRun"> {
  readonly source?: { readonly role?: OrchestrationV2ThreadRole | undefined } | undefined;
}

const isMarkOfLatestRun = (thread: ThreadWithLightMark, mark: OrchestrationV2ThreadMark) => {
  const runStart = thread.latestRun?.startedAt ?? thread.latestRun?.requestedAt;
  return !runStart || Date.parse(mark.at) >= Date.parse(runStart);
};

/** The light put on a thread. One an agent put there describes its run, so it ends with the next. */
export function resolveThreadLightMark(
  thread: ThreadWithLightMark,
): OrchestrationV2ThreadMark | undefined {
  const mark = thread.source?.role?.light;
  return mark && (mark.by === "user" || isMarkOfLatestRun(thread, mark)) ? mark : undefined;
}

/**
 * The entry of the user's lights a thread shows. A light put on the thread never hides that it
 * needs the user or has failed, and hides "working" only when it was put there during that work.
 */
export function resolveShownThreadLight(
  thread: ThreadWithLightMark,
  light: ThreadLight,
  lights: ReadonlyArray<ThreadMarkSetting>,
): ThreadMarkSetting | null {
  const automatic = lights.find((candidate) => candidate.id === light) ?? null;
  if (lightMustShow(light)) return automatic;
  const mark = resolveThreadLightMark(thread);
  const chosen = customMark(mark?.id, lights, isThreadLight);
  if (!mark || !chosen) return automatic;
  return light !== "working" || isMarkOfLatestRun(thread, mark) ? chosen : automatic;
}

const customMark = (
  id: string | undefined,
  marks: ReadonlyArray<ThreadMarkSetting>,
  isBuiltIn: (id: string) => boolean,
) =>
  id === undefined || isBuiltIn(id) ? undefined : marks.find((candidate) => candidate.id === id);
