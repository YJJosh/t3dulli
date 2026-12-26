import { secondTick, toServerClock } from "@t3tools/client-runtime/clock";
import {
  formatWorkingDurationLabel,
  workingDurationShownMs,
} from "@t3tools/client-runtime/state/models";
import type { ThreadTimes } from "@t3tools/client-runtime/state/thread-times";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { HourglassIcon, TimerIcon } from "lucide-react";
import { T, useGT, useMessages, Var } from "gt-react";
import { useSyncExternalStore } from "react";

import { cn } from "~/lib/utils";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { visibleClock } from "~/lib/visibleClock";

// Self-ticking on the shared clock, keeping the snapshot stable until the displayed duration changes.
function useDuration(environmentId: EnvironmentId, since: string | null): string | null {
  const clock = visibleClock(secondTick, useOwnerWindow());
  const readShownMs = () =>
    since === null
      ? null
      : workingDurationShownMs(
          toServerClock(environmentId, clock.getSnapshot()) - Date.parse(since),
        );
  const shownMs = useSyncExternalStore(clock.subscribe, readShownMs, readShownMs);
  const messages = useMessages();
  return shownMs === null ? null : formatWorkingDurationLabel(shownMs, messages);
}

function Duration(props: { environmentId: EnvironmentId; since: string }) {
  return <span className="tabular-nums">{useDuration(props.environmentId, props.since)}</span>;
}

/**
 * Room the rest of the times' line keeps, in rem: beside the times in words, and beside the
 * shorter icons.
 */
const TIMES_ROOM = {
  card: { words: 3.25, icons: 1.25 },
  /** Under the title, where the line's other details can go. */
  detail: { words: 2.25, icons: 1 },
  /** Beside the title and its light. */
  title: { words: 10.5, icons: 5.25 },
} as const;
export type ThreadTimesPlace = keyof typeof TIMES_ROOM;

const WIDE_CHARACTERS = /[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uff00-\uff60]/g;
/** Estimated from the text, since a container query cannot ask whether it fits. */
const textWidth = (text: string) =>
  `${((text.length + (text.match(WIDE_CHARACTERS)?.length ?? 0)) * 0.8).toFixed(2)}ch`;

/**
 * How long a thread has been working and, beside it, how long it has been waiting: in words, as
 * icons where the row is too narrow for them, and at last only the time that matters now.
 */
export function SidebarThreadTimes(props: {
  environmentId: EnvironmentId;
  times: ThreadTimes;
  place: ThreadTimesPlace;
  /** A status in front of the times. */
  label?: string | undefined;
}) {
  const gt = useGT();
  const working = useDuration(props.environmentId, props.times.workingSince);
  const waiting = useDuration(props.environmentId, props.times.waitingSince);
  const words = [
    working === null
      ? null
      : gt({ context: "thread status and how long, e.g. Working 45m" })`Working ${{
          duration: working,
        }}`,
    waiting === null
      ? null
      : gt({ context: "thread status and how long, e.g. Waiting 3m" })`Waiting ${{
          duration: waiting,
        }}`,
  ].filter((text) => text !== null);
  const room = TIMES_ROOM[props.place];
  const label = props.label === undefined ? "" : `${props.label} `;
  const wordsFrom = `(${textWidth(label + words.join(" · "))} + ${room.words}rem)`;
  const iconsFrom = `(${textWidth(label + (working ?? "") + (waiting ?? ""))} + ${room.icons + words.length * 1.125}rem)`;
  // Multiplied up, each form is as wide as it likes or not there at all.
  const above = (from: string) => `(100cqw - ${from}) * 99999`;
  const below = (from: string) => `(${from} - 100cqw) * 99999`;
  const formClassName = "inline-flex items-center overflow-hidden whitespace-nowrap";
  const workingIcon =
    working === null ? null : (
      <span className="inline-flex items-center gap-0.5">
        <TimerIcon className="size-3 shrink-0" />
        {working}
      </span>
    );
  const waitingIcon =
    waiting === null ? null : (
      <span className="inline-flex items-center gap-0.5">
        <HourglassIcon className="size-3 shrink-0" />
        {waiting}
      </span>
    );
  return (
    <span aria-hidden className="inline-flex shrink-0 items-center tabular-nums">
      <span
        data-thread-times="words"
        className={formClassName}
        style={{ maxWidth: `max(0px, ${above(wordsFrom)})` }}
      >
        {words.join(" · ")}
      </span>
      <span
        data-thread-times="icons"
        className={cn(formClassName, "gap-1.5")}
        style={{
          maxWidth: `max(0px, min(${below(wordsFrom)}, ${above(iconsFrom)}))`,
        }}
      >
        {workingIcon}
        {waitingIcon}
      </span>
      <span
        data-thread-times="current"
        className={formClassName}
        style={{ maxWidth: `max(0px, ${below(iconsFrom)})` }}
      >
        {waitingIcon ?? workingIcon}
      </span>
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
              Working for{" "}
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
