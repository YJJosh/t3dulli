import type { ThreadKind, ThreadLight } from "@t3tools/client-runtime/state/thread-light";
import { msg, part, plural, type Msg, useGT } from "gt-react";
import { CheckIcon, TriangleAlertIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";

export const THREAD_LIGHT_LABELS: Record<ThreadLight, string | Msg> = {
  working: msg("Working, you can ignore it"),
  asking: msg("Still working, has a question for you"),
  blocked: msg("Stopped until you answer"),
  done: msg("Finished, not read yet"),
  failed: msg({ context: "thread status" })`Failed`,
  offline: msg({ context: "thread status" })`Offline`,
  idle: msg("Finished and read"),
};

export const THREAD_KIND_LABELS: Record<ThreadKind, string | Msg> = {
  manager: msg("Manager of other threads"),
  managed: msg("Managed by another thread"),
  own: msg("Your own thread, or one you took over"),
  quick: msg("Quick question"),
};

export const THREAD_LIGHT_DOT_CLASSES: Record<ThreadLight, string> = {
  working: "bg-green-500",
  asking: "bg-yellow-400",
  blocked: "bg-red-500",
  done: "bg-blue-500",
  failed: "bg-muted-foreground",
  offline: "border border-muted-foreground/70 bg-sidebar",
  idle: "bg-muted-foreground/35",
};

export const THREAD_KIND_SWATCH_CLASSES: Record<ThreadKind, string> = {
  manager: "bg-blue-500",
  managed: "bg-teal-400",
  own: "bg-purple-500",
  quick: "bg-zinc-400",
};

const THREAD_KIND_ACTIVE_TINT_CLASSES: Record<ThreadKind, string> = {
  manager: "border-blue-500 bg-blue-500/28",
  managed: "border-teal-400 bg-teal-400/28",
  own: "border-purple-500 bg-purple-500/28",
  quick: "border-zinc-400 bg-zinc-400/28",
};

const THREAD_KIND_TINT_CLASSES: Record<ThreadKind, string> = {
  manager: "border-blue-500 bg-blue-500/12",
  managed: "border-teal-400 bg-teal-400/12",
  own: "border-purple-500 bg-purple-500/12",
  quick: "border-zinc-400 bg-zinc-400/12",
};

/** The kind's color behind a row, with a strip at its start. The row isolates its stacking. */
export function ThreadKindTint({
  kind,
  active = false,
}: {
  readonly kind: ThreadKind;
  /** The open thread, which stands out by a stronger tint of the same color. */
  readonly active?: boolean;
}) {
  return (
    <span
      aria-hidden
      data-thread-kind={kind}
      className={cn(
        "pointer-events-none absolute inset-0 -z-10 rounded-md border-s-3",
        (active ? THREAD_KIND_ACTIVE_TINT_CLASSES : THREAD_KIND_TINT_CLASSES)[kind],
      )}
    />
  );
}

/** The light alone. Each one differs in shape or sign too, so it reads without color. */
export function ThreadLightMark({
  light,
  count = 1,
}: {
  readonly light: ThreadLight;
  readonly count?: number;
}) {
  if (light === "idle") return <span aria-hidden className="size-4.5 shrink-0" />;
  if (light === "done") {
    return <CheckIcon aria-hidden strokeWidth={3} className="size-4 shrink-0 text-info" />;
  }
  if (light === "failed") {
    return <TriangleAlertIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />;
  }
  return (
    <span
      aria-hidden
      className={cn(
        "inline-grid size-4.5 shrink-0 place-items-center rounded-full text-2xs leading-none font-bold tabular-nums",
        light === "blocked" ? "text-white" : "text-black",
        light === "offline"
          ? "border-2 border-muted-foreground/60"
          : THREAD_LIGHT_DOT_CLASSES[light],
      )}
    >
      {light === "blocked" ? "!" : light === "asking" ? (count > 9 ? "9+" : count) : null}
    </span>
  );
}

export function useThreadLightLabel() {
  const gt = useGT();
  return (light: ThreadLight, count: number): string => {
    switch (light) {
      case "working":
        return gt`Working, you can ignore it`;
      case "asking":
        return gt`${plural(
          { count },
          {
            one: part`Still working, ${{ count }} thing needs you`,
            other: part`Still working, ${{ count }} things need you`,
          },
        )}`;
      case "blocked":
        return gt`Stopped until you answer`;
      case "done":
        return gt`Finished, not read yet`;
      case "failed":
        return gt({ context: "thread status" })`Failed`;
      case "offline":
        return gt({ context: "thread status" })`Offline`;
      case "idle":
        return gt`Finished and read`;
    }
  };
}

export function ThreadLightIndicator(props: {
  readonly light: ThreadLight;
  readonly count: number;
  /** What the row knows beyond the light, such as "Approval". */
  readonly detail: string | null;
}) {
  const label = useThreadLightLabel()(props.light, props.count);
  if (props.light === "idle") return null;
  const mark = <ThreadLightMark light={props.light} count={props.count} />;
  return (
    <SharedTooltipTrigger
      side="right"
      render={<span data-thread-light={props.light} className="inline-flex shrink-0" />}
      label={props.detail === null ? label : `${props.detail} · ${label}`}
    >
      {mark}
    </SharedTooltipTrigger>
  );
}
