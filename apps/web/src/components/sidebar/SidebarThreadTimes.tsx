import { secondTick, toServerClock } from "@t3tools/client-runtime/clock";
import {
  formatWorkingDurationLabel,
  workingDurationShownMs,
} from "@t3tools/client-runtime/state/models";
import type { ThreadTimes } from "@t3tools/client-runtime/state/thread-times";
import type { EnvironmentId } from "@t3tools/contracts";
import { HourglassIcon, TimerIcon } from "lucide-react";
import { T, useMessages, Var } from "gt-react";
import { useSyncExternalStore } from "react";

// Self-ticking on the shared clock, keeping the snapshot stable until the displayed duration changes.
function Duration(props: { environmentId: EnvironmentId; since: string }) {
  const sinceMs = Date.parse(props.since);
  const readShownMs = () =>
    workingDurationShownMs(toServerClock(props.environmentId, secondTick.getSnapshot()) - sinceMs);
  const shownMs = useSyncExternalStore(secondTick.subscribe, readShownMs, readShownMs);
  const messages = useMessages();
  return <span className="tabular-nums">{formatWorkingDurationLabel(shownMs, messages)}</span>;
}

/** How long a thread has been going and, beside it, how long it has been waiting. */
export function SidebarThreadTimes(props: { environmentId: EnvironmentId; times: ThreadTimes }) {
  const { workingSince, waitingSince } = props.times;
  return (
    // The icons set these apart from "last active", which is a bare number.
    <span aria-hidden className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap">
      {workingSince !== null ? (
        <span data-thread-time="working" className="inline-flex items-center gap-0.5">
          <TimerIcon className="size-3 shrink-0" />
          <Duration environmentId={props.environmentId} since={workingSince} />
        </span>
      ) : null}
      {waitingSince !== null ? (
        <span data-thread-time="waiting" className="inline-flex items-center gap-0.5">
          <HourglassIcon className="size-3 shrink-0" />
          <Duration environmentId={props.environmentId} since={waitingSince} />
        </span>
      ) : null}
    </span>
  );
}

/** The same times in words, for the hover card. */
export function ThreadTimesLines(props: { environmentId: EnvironmentId; times: ThreadTimes }) {
  const { workingSince, waitingSince } = props.times;
  return (
    <>
      {workingSince !== null ? (
        <div className="flex min-w-0 items-center gap-2">
          <TimerIcon aria-hidden className="size-3 shrink-0" />
          <div className="min-w-0 text-foreground/75">
            <T context="how long the agent has been on the current work, waits included">
              Going for{" "}
              <Var>
                <Duration environmentId={props.environmentId} since={workingSince} />
              </Var>
            </T>
          </div>
        </div>
      ) : null}
      {waitingSince !== null ? (
        <div className="flex min-w-0 items-center gap-2">
          <HourglassIcon aria-hidden className="size-3 shrink-0" />
          <div className="min-w-0 text-foreground/75">
            <T context="how long the thread has been waiting for the current thing">
              Waiting for{" "}
              <Var>
                <Duration environmentId={props.environmentId} since={waitingSince} />
              </Var>
            </T>
          </div>
        </div>
      ) : null}
    </>
  );
}
