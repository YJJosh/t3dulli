import { useAtomValue } from "@effect/atom-react";
import {
  isThreadKind,
  isThreadLight,
  type ThreadKind,
  type ThreadLight,
} from "@t3tools/client-runtime/state/thread-light";
import {
  type EnvironmentId,
  type ProjectIconColor,
  type ThreadMarkSetting,
} from "@t3tools/contracts";
import { msg, part, plural, type Msg, useGT, useMessages } from "gt-react";
import { CheckIcon, TriangleAlertIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { serverEnvironment } from "~/state/server";
import { DEFAULT_THREAD_MARK_SETTINGS, type ThreadMarkSettings } from "~/threadMarkSettings";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";

const THREAD_LIGHT_LABELS: Record<ThreadLight, string | Msg> = {
  working: msg("Working, you can ignore it"),
  asking: msg("Still working, has a question for you"),
  blocked: msg("Stopped until you answer"),
  done: msg("Finished, not read yet"),
  failed: msg({ context: "thread status" })`Failed`,
  offline: msg({ context: "thread status" })`Offline`,
  idle: msg("Finished and read"),
};

const THREAD_KIND_LABELS: Record<ThreadKind, string | Msg> = {
  manager: msg("Manager of other threads"),
  managed: msg("Managed by another thread"),
  own: msg("Your own thread, or one you took over"),
  quick: msg("Quick question"),
};

export function useThreadMarkSettings(environmentId: EnvironmentId): ThreadMarkSettings {
  return (
    useAtomValue(serverEnvironment.settingsValueAtom(environmentId)) ?? DEFAULT_THREAD_MARK_SETTINGS
  );
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const firstLetter = (name: string) => {
  const [first] = graphemes.segment(name.trim());
  return first?.segment.toLocaleUpperCase();
};

/** Sets `--mark`, which every part of a thread's color or light draws with. */
const MARK_COLOR_CLASSES: Record<ProjectIconColor, string> = {
  gray: "[--mark:var(--color-zinc-400)]",
  red: "[--mark:var(--color-red-500)]",
  orange: "[--mark:var(--color-orange-500)]",
  amber: "[--mark:var(--color-amber-500)]",
  yellow: "[--mark:var(--color-yellow-400)]",
  lime: "[--mark:var(--color-lime-500)]",
  green: "[--mark:var(--color-green-500)]",
  emerald: "[--mark:var(--color-emerald-500)]",
  teal: "[--mark:var(--color-teal-400)]",
  cyan: "[--mark:var(--color-cyan-500)]",
  sky: "[--mark:var(--color-sky-500)]",
  blue: "[--mark:var(--color-blue-500)]",
  indigo: "[--mark:var(--color-indigo-500)]",
  violet: "[--mark:var(--color-violet-500)]",
  purple: "[--mark:var(--color-purple-500)]",
  fuchsia: "[--mark:var(--color-fuchsia-500)]",
  pink: "[--mark:var(--color-pink-500)]",
  rose: "[--mark:var(--color-rose-500)]",
};

// White reads better than black on these.
const DARK_MARK_COLORS: ReadonlySet<ProjectIconColor> = new Set([
  "red",
  "blue",
  "indigo",
  "violet",
  "purple",
  "fuchsia",
  "pink",
  "rose",
]);

/** The name the user gave a color or light, else the built-in one. */
export function useThreadMarkName() {
  const m = useMessages();
  return (mark: ThreadMarkSetting): string => {
    if (mark.name) return mark.name;
    if (isThreadKind(mark.id)) return m(THREAD_KIND_LABELS[mark.id]);
    if (isThreadLight(mark.id)) return m(THREAD_LIGHT_LABELS[mark.id]);
    return m(msg("Untitled"));
  };
}

/** A filled shape in the mark's color. */
export function ThreadMarkSwatch(props: {
  readonly color: ProjectIconColor;
  readonly shape: "ball" | "square";
  readonly className?: string | undefined;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "shrink-0 bg-(--mark)",
        props.shape === "ball" ? "rounded-full" : "rounded-xs",
        MARK_COLOR_CLASSES[props.color],
        props.className ?? "size-3.5",
      )}
    />
  );
}

/** The thread's color behind a row, with a strip at its start. The row isolates its stacking. */
export function ThreadColorTint({
  mark,
  active = false,
}: {
  readonly mark: ThreadMarkSetting;
  /** The open thread, which stands out by a stronger tint of the same color. */
  readonly active?: boolean;
}) {
  return (
    <span
      aria-hidden
      data-thread-color={mark.id}
      className={cn(
        "pointer-events-none absolute inset-0 -z-10 rounded-md border-s-3 border-(--mark)",
        MARK_COLOR_CLASSES[mark.color],
        active ? "bg-(--mark)/28" : "bg-(--mark)/12",
      )}
    />
  );
}

/** The light alone. Each one differs in shape or sign too, so it reads without color. */
export function ThreadLightMark({
  mark,
  count = 1,
}: {
  readonly mark: ThreadMarkSetting;
  readonly count?: number;
}) {
  const colorClass = MARK_COLOR_CLASSES[mark.color];
  if (mark.id === "done") {
    return (
      <CheckIcon
        aria-hidden
        strokeWidth={3}
        className={cn("size-4 shrink-0 text-(--mark)", colorClass)}
      />
    );
  }
  if (mark.id === "failed") {
    return (
      <TriangleAlertIcon aria-hidden className={cn("size-4 shrink-0 text-(--mark)", colorClass)} />
    );
  }
  const sign =
    mark.id === "blocked"
      ? "!"
      : mark.id === "asking"
        ? count > 9
          ? "9+"
          : count
        : isThreadLight(mark.id)
          ? null
          : firstLetter(mark.name);
  return (
    <span
      aria-hidden
      className={cn(
        "inline-grid size-4.5 shrink-0 place-items-center rounded-full text-2xs leading-none font-bold tabular-nums",
        colorClass,
        DARK_MARK_COLORS.has(mark.color) ? "text-white" : "text-black",
        mark.id === "offline" ? "border-2 border-(--mark)" : "bg-(--mark)",
      )}
    >
      {sign}
    </span>
  );
}

export function useThreadLightLabel() {
  const gt = useGT();
  const markName = useThreadMarkName();
  return (mark: ThreadMarkSetting, count: number): string =>
    mark.id === "asking" && !mark.name
      ? gt`${plural(
          { count },
          {
            one: part`Still working, ${{ count }} thing needs you`,
            other: part`Still working, ${{ count }} things need you`,
          },
        )}`
      : markName(mark);
}

export function ThreadLightIndicator(props: {
  readonly mark: ThreadMarkSetting;
  readonly count: number;
  /** What the row knows beyond the light, such as "Approval". */
  readonly detail: string | null;
}) {
  const label = useThreadLightLabel()(props.mark, props.count);
  return (
    <SharedTooltipTrigger
      side="right"
      render={<span data-thread-light={props.mark.id} className="inline-flex shrink-0" />}
      label={props.detail === null ? label : `${props.detail} · ${label}`}
    >
      <ThreadLightMark mark={props.mark} count={props.count} />
    </SharedTooltipTrigger>
  );
}
