import * as DateTime from "effect/DateTime";

import {
  resolveThreadWorkingStartedAt,
  threadRuntimeIsActive,
  type EnvironmentThreadShell,
} from "./models.ts";
import { planAwaitsUser } from "./threadLight.ts";
import { resolveThreadListStatus, type ThreadListStatusInput } from "./threadStatus.ts";

export interface ThreadTimes {
  /** When the message to a thread at rest started; nothing after it resets this until it rests. */
  readonly workingSince: string | null;
  /** Start of the current wait, or null while the agent works. */
  readonly waitingSince: string | null;
}

export type ThreadTimesInput = ThreadListStatusInput &
  Pick<EnvironmentThreadShell, "latestRun" | "hasActionableProposedPlan" | "interactionMode"> & {
    readonly source?:
      | Pick<
          EnvironmentThreadShell["source"],
          "pendingRuntimeRequest" | "heldWorkStartedAt" | "threadWaitStartedAt"
        >
      | undefined;
  };

const AT_REST: ThreadTimes = { workingSince: null, waitingSince: null };

const isoOrNull = (value: DateTime.Utc | null | undefined) =>
  value == null ? null : DateTime.formatIso(value);

function threadWaitingSince(thread: ThreadTimesInput): string | null {
  const request = thread.source?.pendingRuntimeRequest;
  const stoppedAt = thread.latestRun?.completedAt ?? null;
  const active = threadRuntimeIsActive(thread.runtime);
  if (
    request != null &&
    request.kind !== "auth_refresh" &&
    (request.blocking !== false || !active)
  ) {
    const askedAt = DateTime.formatIso(request.createdAt);
    // An async question waits only once the agent has nothing else to do.
    return request.blocking === false && stoppedAt !== null && stoppedAt > askedAt
      ? stoppedAt
      : askedAt;
  }
  if (active) {
    return thread.runtime?.status === "running" && thread.blockedOnThreadWait === true
      ? isoOrNull(thread.source?.threadWaitStartedAt)
      : null;
  }
  return thread.runtime?.status === "idle" || thread.hasPendingUserInput || planAwaitsUser(thread)
    ? stoppedAt
    : null;
}

/**
 * How long a thread has been working and, apart from that, how long it has been waiting. Null where
 * the thread is at rest or its server is too old to say.
 */
export function resolveThreadTimes(thread: ThreadTimesInput): ThreadTimes {
  switch (resolveThreadListStatus(thread)) {
    case "connecting":
    case "reconnecting":
    case "offline":
    case "failed":
    case "limited":
      return AT_REST;
  }
  const waitingSince = threadWaitingSince(thread);
  return {
    workingSince:
      resolveThreadWorkingStartedAt(thread) ??
      (waitingSince === null ? null : isoOrNull(thread.source?.heldWorkStartedAt)),
    waitingSince,
  };
}
