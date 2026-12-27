import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  listThreadGroupMembers,
  toggleThreadGroupCollapse,
  toggleThreadGroupWorking,
  threadGroupPinnable,
  threadGroupPullRequestCount,
  threadGroups,
  type ThreadGroupDestination,
} from "@t3tools/client-runtime/state/thread-groups";
import {
  canSnooze,
  hasQueuedTurnStart,
  QUEUED_TURN_START_GRACE_MS,
} from "@t3tools/client-runtime/state/thread-settled";
import {
  lightMustShow,
  isThreadLight,
  managerCanAnswer,
  resolveShownThreadLight,
  resolveThreadGroupColor,
  resolveThreadLight,
  type ThreadLight,
  type ThreadManagers,
  threadWaitingCount,
} from "@t3tools/client-runtime/state/thread-light";
import { ThreadColorTint, ThreadLightMark, useThreadLightLabel } from "../ThreadLight";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import * as Schema from "effect/Schema";
import { useLayoutEffect, useState, type ReactNode } from "react";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useDeadlinePassed } from "../../hooks/useDeadline";
import { observeResize } from "~/lib/observeResize";
import type { ThreadMarkSettings } from "../../threadMarkSettings";
import { useUiStateStore } from "../../uiStateStore";
import { pickSnoozePreset, resolveSnoozePresets, type SnoozePreset } from "../Sidebar.snooze";
import { requestCustomSnooze } from "../customSnoozeDialogStore";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import type { ThreadGroup } from "@t3tools/contracts/orchestrationV2";
import type { ProjectIconColor } from "@t3tools/contracts/project";
import type { ThreadMarkSetting } from "@t3tools/contracts/settings";
import { T, useGT, useMessages } from "gt-react";
import {
  AlarmClockOffIcon,
  ClockIcon,
  ChevronDownIcon,
  CircleCheckIcon,
  EllipsisIcon,
  PencilIcon,
  PinIcon,
  PinOffIcon,
  SquarePenIcon,
  Undo2Icon,
  UngroupIcon,
} from "lucide-react";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { ThreadGroupIcon } from "../ProjectFavicon";
import { projectIconTintClassName } from "../../projectIconColors";
import {
  animateSidebarLayoutChanges,
  resolveThreadLastVisitedAt,
  type SidebarSection,
} from "../Sidebar.logic";
import {
  SIDEBAR_GROUP_DRAG_OFFSET,
  SIDEBAR_SORTABLE_DRAG_DISABLED,
  SIDEBAR_SORTABLE_DRAG_ENABLED,
  SnoozeWakeLabel,
  resolveSidebarThreadStatus,
  TopStatusIcon,
} from "./SidebarThreadRow";
import { Button } from "../ui/button";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
  MenuSub,
  MenuSubTrigger,
  MenuSubPopup,
  MenuItemDetail,
} from "../ui/menu";

type Thread = EnvironmentThreadShell;
interface Outline {
  readonly id: string;
  readonly group: ThreadGroup;
  readonly members: readonly Thread[];
  /** The Settled page lists only some of the group's loaded settled threads. */
  readonly partial: boolean;
  readonly section: SidebarSection;
  readonly active: boolean;
  readonly collapsed: boolean;
  /** The thread keys that draw a row under the heading, in order. */
  readonly rowKeys: readonly string[];
  readonly rowKeySet: ReadonlySet<string>;
  /** The Working section at the end of the group. `rowKeys` here are the rows it draws. */
  readonly working: {
    readonly id: string;
    readonly count: number;
    readonly expanded: boolean;
    readonly rowKeys: readonly string[];
  } | null;
  readonly sharedWakeAt: string | null;
}

// Most urgent first. A group with nothing to show keeps its count.
const HEADING_LIGHT_ORDER: ReadonlyArray<ThreadLight> = ["blocked", "asking", "failed"];
const HEADING_CUSTOM_RANK = HEADING_LIGHT_ORDER.length;
const HEADING_QUIET_ORDER: ReadonlyArray<ThreadLight> = ["working", "done", "offline"];

/**
 * What a collapsed group shows for its threads: the light that needs the user most. A light of the
 * user's own comes right after those. A machine with lights off gives the thread's status instead.
 */
function resolveHeadingLight(
  members: readonly Thread[],
  localLastVisitedAtById: Readonly<Record<string, string>>,
  managers: ThreadManagers,
  marksFor: (environmentId: EnvironmentId) => ThreadMarkSettings,
) {
  let best: {
    mark: ThreadMarkSetting | null;
    thread: Thread;
    lastVisitedAt: string | undefined;
    count: number;
    rank: number;
  } | null = null;
  for (const thread of members) {
    const lastVisitedAt = resolveThreadLastVisitedAt(
      thread.lastVisitedAt,
      localLastVisitedAtById[scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))],
    );
    const light = resolveThreadLight(
      { ...thread, lastVisitedAt },
      { managerCanAnswer: managerCanAnswer(thread, managers) },
    );
    const settings = marksFor(thread.environmentId);
    const mark = settings.threadLightsEnabled
      ? resolveShownThreadLight(thread, light, settings.threadLights)
      : null;
    if (settings.threadLightsEnabled && mark === null && !lightMustShow(light)) continue;
    const urgentRank = HEADING_LIGHT_ORDER.indexOf(light);
    const quietRank = HEADING_QUIET_ORDER.indexOf(light);
    const isCustom = mark !== null && !isThreadLight(mark.id);
    if (urgentRank === -1 && quietRank === -1 && !isCustom) continue;
    const rank =
      urgentRank !== -1 ? urgentRank : HEADING_CUSTOM_RANK + (isCustom ? 0 : quietRank + 1);
    const count = threadWaitingCount(thread);
    if (best === null || rank < best.rank) best = { mark, thread, lastVisitedAt, count, rank };
    else if (rank === best.rank && light === "asking") best.count += count;
  }
  return best;
}

/** The group of a heading's row id. Undefined for a thread row. */
export const outlineGroupId = (rowId: string) => /^group:[a-z]+:(.+)$/.exec(rowId)?.[1];
/** The section a heading's row id lists in. */
export const outlineSection = (rowId: string) => /^group:([a-z]+):/.exec(rowId)?.[1];

const keyOf = (thread: Thread) => scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));

// One outline for each group in each section. `toggled` holds the groups' saved toggles.
function sidebarOutlines(
  sections: ReadonlyArray<readonly [SidebarSection, readonly Thread[]]>,
  toggled: ReadonlySet<string>,
  activeKey: string | null,
  settledThreads: readonly Thread[],
  loadedThreads: readonly Thread[],
  isWorking: (thread: Thread) => boolean,
) {
  const result = new Map<string, Outline>();
  const settledGroups = threadGroups(settledThreads);
  // A group's icon lives on its members; the first that has one shows in every section.
  const groupIcons = new Map<string, NonNullable<ThreadGroup["icon"]>>();
  for (const thread of loadedThreads) {
    if (thread.group?.icon && !groupIcons.has(thread.group.id))
      groupIcons.set(thread.group.id, thread.group.icon);
  }
  for (const [section, threads] of sections) {
    for (const [groupId, members] of threadGroups(threads)) {
      const keys = members.map(keyOf);
      const id = `group:${section}:${groupId}`;
      const group = members[0]!.group!;
      const icon = groupIcons.get(groupId);
      const listed = listThreadGroupMembers({
        section,
        groupId,
        members,
        toggled,
        isOpen: (thread) => keyOf(thread) === activeKey,
        isWorking,
      });
      const rowKeys = listed.rows.map(keyOf);
      const outline = {
        id,
        group: icon ? { ...group, icon } : group,
        section,
        members,
        partial:
          section === "settled" && (settledGroups.get(groupId)?.length ?? 0) > members.length,
        active: activeKey !== null && keys.includes(activeKey),
        collapsed: listed.collapsed,
        rowKeys,
        rowKeySet: new Set(rowKeys),
        working: listed.working && {
          id: `group-working:${section}:${groupId}`,
          count: listed.working.count,
          expanded: listed.working.expanded,
          rowKeys: listed.working.rows.map(keyOf),
        },
        sharedWakeAt:
          section === "snoozed" && members.every((t) => t.snoozedUntil === members[0]!.snoozedUntil)
            ? (members[0]!.snoozedUntil ?? null)
            : null,
      };
      for (const key of keys) result.set(key, outline);
    }
  }
  return result;
}

const COLLAPSED_GROUPS_KEY = "t3code:sidebar:collapsed-groups";
const CollapsedGroupIds = Schema.Array(Schema.String);
const NO_COLLAPSED_GROUPS: ReadonlyArray<string> = [];

/**
 * The sidebar's group outlines and the collapse state they depend on. This is a hook so that
 * its maps are frozen for the sidebar: a map built in the sidebar's render and read on both
 * sides of a hook call stops the compiler from caching the drag callbacks.
 */
export function useSidebarOutlines(input: {
  readonly sections: ReadonlyArray<readonly [SidebarSection, readonly Thread[]]>;
  readonly routeKey: string | null;
  /** Every thread key the sections list, in order. */
  readonly threadKeys: readonly string[];
  /** Every loaded settled thread, to tell a group the Settled page shows in part. */
  readonly settledThreads: readonly Thread[];
  /** Every loaded thread, so a heading finds its group's icon in a closed section. */
  readonly loadedThreads: readonly Thread[];
  readonly isWorking: (thread: Thread) => boolean;
}) {
  const { routeKey, threadKeys } = input;
  const [stored, setStored] = useLocalStorage(
    COLLAPSED_GROUPS_KEY,
    NO_COLLAPSED_GROUPS,
    CollapsedGroupIds,
  );
  const toggleGroup = (section: SidebarSection, groupId: string) =>
    setStored((toggled) => toggleThreadGroupCollapse(toggled, section, groupId));
  const toggleGroupWorking = (groupId: string) =>
    setStored((toggled) => toggleThreadGroupWorking(toggled, groupId));
  const outlines = sidebarOutlines(
    input.sections,
    new Set(stored),
    routeKey,
    input.settledThreads,
    input.loadedThreads,
    input.isWorking,
  );
  return {
    /** By thread key. */
    outlines,
    /** By heading row id. */
    groupOutlines: new Map([...outlines.values()].map((outline) => [outline.id, outline])),
    /** By group id. A group with rows in two sections has two outlines; either names it. */
    groupOutlinesByGroup: new Map(
      [...outlines.values()].map((outline) => [outline.group.id, outline]),
    ),
    toggleGroup,
    toggleGroupWorking,
    // The drawn rows from top to bottom. A group's members are adjacent, so its first lists them all.
    orderedThreadKeys: threadKeys.flatMap((key) => {
      const outline = outlines.get(key);
      if (!outline) return [key];
      if (keyOf(outline.members[0]!) !== key) return [];
      return [...outline.rowKeys, ...(outline.working?.rowKeys ?? [])];
    }),
  };
}

/** The elements below a group's heading that belong to the group, from its `li`. */
export function outlineElements(heading: Element, outline: Outline): HTMLElement[] {
  const ids = new Set(outline.rowKeySet);
  if (outline.working) ids.add(outline.working.id);
  const rows: HTMLElement[] = [];
  for (
    let row = heading.nextElementSibling;
    row instanceof HTMLElement && ids.has(row.dataset.threadItem ?? row.dataset.groupWorking ?? "");
    row = row.nextElementSibling
  ) {
    rows.push(row);
  }
  return rows;
}

/**
 * The Working section at the end of a group: its heading and, in `children`, its rows. The list
 * sorts it as one block, so its threads keep their own places in the saved order.
 */
export function SidebarGroupWorkingSection(props: {
  outline: Outline;
  working: NonNullable<Outline["working"]>;
  tint: ProjectIconColor | undefined;
  /** The heading of this group is being dragged, and the section moves with it. */
  followsGroupDrag: boolean;
  contextDrag: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const gt = useGT();
  const { working, followsGroupDrag } = props;
  const hasRows = working.rowKeys.length > 0;
  const { setNodeRef, transform, transition } = useSortable({
    id: working.id,
    disabled: SIDEBAR_SORTABLE_DRAG_DISABLED,
    animateLayoutChanges: animateSidebarLayoutChanges,
  });
  return (
    <li
      ref={setNodeRef}
      data-group-working={working.id}
      data-thread-selection-safe
      className={cn("relative list-none", followsGroupDrag && "z-20 bg-sidebar")}
      style={{
        transform: followsGroupDrag
          ? `translate3d(0, var(${SIDEBAR_GROUP_DRAG_OFFSET}, 0px), 0)`
          : props.contextDrag
            ? undefined
            : CSS.Translate.toString(transform),
        transition: followsGroupDrag ? "none" : transition,
      }}
    >
      <div
        className={cn(
          "relative h-8 ps-5",
          props.tint &&
            cn(
              "isolate before:absolute before:inset-x-0 before:-top-px before:bottom-0 before:-z-10",
              !hasRows && "before:rounded-b-md",
              projectIconTintClassName(props.tint),
            ),
        )}
      >
        <span
          aria-hidden
          className={cn(
            "pointer-events-none absolute start-3 -top-px bottom-0 w-2 text-sidebar-foreground",
            props.outline.active ? "opacity-40" : "opacity-20",
          )}
        >
          {hasRows ? <span className="absolute inset-y-0 start-0 border-s border-current" /> : null}
          <span className="absolute start-0 top-0 h-[calc(50%+1px)] w-full rounded-es border-s border-b border-current" />
        </span>
        <CollapsibleSectionHeader
          data-sidebar-row={working.id}
          data-sidebar-parent={props.outline.id}
          onClick={props.onToggle}
          expanded={working.expanded}
          accessory={<span className="font-normal tabular-nums">{working.count}</span>}
        >
          {gt({ context: "sidebar section" })`Working`}
        </CollapsibleSectionHeader>
      </div>
      {hasRows ? <ul className="mt-px flex flex-col gap-px">{props.children}</ul> : null}
    </li>
  );
}

export function SidebarThreadGroup(props: {
  outline: Outline;
  managers: ThreadManagers;
  marksFor: (environmentId: EnvironmentId) => ThreadMarkSettings;
  canEdit: boolean;
  canSettle: boolean;
  canPin: boolean;
  /** Pins the threads under the heading, or in Pinned unpins every pinned thread of the group. */
  onPin: (outlineId: string) => void;
  /** Dragging the heading moves the group. */
  draggable: boolean;
  /** The drag left the list, so the heading stays in place. */
  contextDrag: boolean;
  onToggle: () => void;
  onSettle: () => void;
  timestampFormat: TimestampFormat;
  onSnooze: (choice: Pick<SnoozePreset, "snoozedUntil">) => void;
  onWake: () => void;
  onEdit: (action: "rename" | "dissolve") => void;
  /** Read when the menu opens: the projects and machines a new thread in the group can start in. */
  newThreadDestinations: () => readonly ThreadGroupDestination[];
  onNewThread: (projectRef: ScopedProjectRef) => void;
  tint: ProjectIconColor | undefined;
}) {
  const gt = useGT();
  const { group, active, collapsed, members, id, section } = props.outline;
  const settled = section === "settled";
  const snoozed = section === "snoozed";
  const m = useMessages();
  const [presets, setPresets] = useState<readonly SnoozePreset[]>([]);
  const [destinations, setDestinations] = useState<readonly ThreadGroupDestination[]>([]);
  const { environmentId } = members[0]!;
  const [menuOpen, setMenuOpen] = useState(false);
  // Right click opens the menu at the pointer; the ⋯ button opens it under the button.
  const [menuPoint, setMenuPoint] = useState<{ x: number; y: number } | null>(null);
  // Read when the menu opens and advanced only at the edges of a member's
  // queued-turn grace, the one clock input to whether the group may snooze. The
  // grace spans both sides of the message time, so a message dated ahead by
  // another device's clock enters it later.
  const [snoozeGateNowMs, setSnoozeGateNowMs] = useState(0);
  const snoozeGateNow = new Date(snoozeGateNowMs).toISOString();
  let snoozeGateEdgeAt: number | null = null;
  if (menuOpen && !snoozed) {
    for (const member of members) {
      const messageAt = Date.parse(member.latestUserMessageAt ?? "");
      if (Number.isNaN(messageAt)) continue;
      if (!hasQueuedTurnStart(member, { now: member.latestUserMessageAt ?? "" })) continue;
      // The grace holds through its last millisecond, so it ends one after.
      for (const edgeAt of [
        messageAt - QUEUED_TURN_START_GRACE_MS,
        messageAt + QUEUED_TURN_START_GRACE_MS + 1,
      ]) {
        if (edgeAt <= snoozeGateNowMs) continue;
        if (snoozeGateEdgeAt === null || edgeAt < snoozeGateEdgeAt) snoozeGateEdgeAt = edgeAt;
      }
    }
  }
  const snoozeGateEdgePassed = useDeadlinePassed(snoozeGateEdgeAt);
  if (snoozeGateEdgePassed && snoozeGateEdgeAt !== null) {
    const edgeAt = snoozeGateEdgeAt;
    // Reading the clock in the updater moves past every edge that passed meanwhile
    // (e.g. across a laptop sleep) in one step.
    setSnoozeGateNowMs(() => Math.max(Date.now(), edgeAt));
  }
  const prepareMenu = () => {
    const now = new Date();
    setSnoozeGateNowMs(now.getTime());
    setDestinations(props.newThreadDestinations());
    if (!snoozed) setPresets(resolveSnoozePresets(now, props.timestampFormat, environmentId, m));
  };
  const sharedWake = props.outline.sharedWakeAt;
  // Threads the user set aside stay plain, in a group or not.
  const isParked = props.outline.section === "snoozed" || props.outline.section === "settled";
  const localLastVisitedAtById = useUiStateStore((state) =>
    collapsed && !isParked ? state.threadLastVisitedAtById : null,
  );
  const headingLight = localLastVisitedAtById
    ? resolveHeadingLight(members, localLastVisitedAtById, props.managers, props.marksFor)
    : null;
  const lightLabel = useThreadLightLabel();
  const headingStatus =
    headingLight && headingLight.mark === null
      ? resolveSidebarThreadStatus(headingLight.thread, headingLight.lastVisitedAt, null, gt, {
          managerCanAnswer: managerCanAnswer(headingLight.thread, props.managers),
        }).topStatus
      : null;
  const groupColor =
    collapsed && !props.tint && !isParked
      ? resolveThreadGroupColor(members, props.managers, (environmentId) => {
          const settings = props.marksFor(environmentId);
          return settings.threadColorsEnabled ? settings.threadColors : [];
        })
      : null;
  const pullRequestCount = threadGroupPullRequestCount(members);
  const pullRequestLabel = `${pullRequestCount}${props.outline.partial ? "+" : ""}`;
  const { listeners, node, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
    disabled: props.draggable ? SIDEBAR_SORTABLE_DRAG_ENABLED : SIDEBAR_SORTABLE_DRAG_DISABLED,
    animateLayoutChanges: animateSidebarLayoutChanges,
  });
  const [cutOffName, setCutOffName] = useState<string | null>(null);
  const dragging = isDragging && !props.contextDrag;
  const offset = dragging ? (transform?.y ?? 0) : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the lifted heading's offset to its member rows, so they move in the same frame
  useLayoutEffect(() => {
    if (!node.current) return;
    for (const row of outlineElements(node.current, props.outline)) {
      if (offset === null) row.style.removeProperty(SIDEBAR_GROUP_DRAG_OFFSET);
      else row.style.setProperty(SIDEBAR_GROUP_DRAG_OFFSET, `${offset}px`);
    }
  }, [props.outline, node, offset]);
  return (
    <li
      ref={setNodeRef}
      // The gap above is padding: the drag preview sums row heights and ignores margins.
      className={cn(
        "group/thread-group relative flex h-9 shrink-0 list-none items-center pt-1",
        props.tint &&
          cn(
            "isolate before:absolute before:inset-x-0 before:top-1 before:bottom-0 before:-z-10 before:rounded-t-md",
            props.outline.rowKeys.length === 0 && !props.outline.working && "before:rounded-b-md",
            projectIconTintClassName(props.tint),
          ),
        dragging && "z-20 rounded-md bg-sidebar shadow-lg",
      )}
      style={{
        transform: props.contextDrag ? undefined : CSS.Translate.toString(transform),
        transition,
        visibility: !dragging && transform?.scaleY === 0 ? "hidden" : undefined,
      }}
      // React bubbles events from the portaled menu here; only the heading's own DOM counts.
      onPointerDown={(event) => {
        if (event.currentTarget.contains(event.target as Node)) listeners?.onPointerDown?.(event);
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        if (!event.currentTarget.contains(event.target as Node)) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        // The keyboard menu key reports no pointer position.
        setMenuPoint(
          event.clientX === 0 && event.clientY === 0
            ? { x: bounds.left, y: bounds.bottom }
            : { x: event.clientX, y: event.clientY },
        );
        prepareMenu();
        setMenuOpen(true);
      }}
    >
      <button
        type="button"
        data-sidebar-row={id}
        data-sidebar-parent={
          section === "active" || section === "pinned" ? undefined : `shelf:${section}`
        }
        aria-expanded={!collapsed}
        onClick={props.onToggle}
        className={cn(
          // The count ends where the rows' status icons end. A touch screen shows the menu button beside it.
          "relative isolate flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md ps-1.5 pe-2.5 any-pointer-coarse:pe-9 text-left text-sm font-medium outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          active
            ? "text-sidebar-foreground"
            : "text-sidebar-foreground/75 hover:text-sidebar-foreground",
        )}
      >
        {/* Open groups leave the color to their rows, and a group's own tint comes first. */}
        {groupColor ? <ThreadColorTint mark={groupColor} /> : null}
        <ChevronDownIcon
          className={cn("size-3 shrink-0 text-icon-muted", collapsed && "-rotate-90")}
        />
        {group.icon ? <ThreadGroupIcon icon={group.icon} className="size-4 shrink-0" /> : null}
        <SharedTooltipTrigger
          render={
            <span
              ref={(name) => {
                if (name === null) return;
                return observeResize(name, () =>
                  setCutOffName(name.scrollWidth > name.clientWidth ? group.name : null),
                );
              }}
              className="min-w-0 flex-1 truncate"
              dir={textDirection(group.name)}
            />
          }
          label={group.name}
          align="start"
          disabled={cutOffName !== group.name || isDragging || menuOpen}
        >
          {group.name}
        </SharedTooltipTrigger>
        {sharedWake ? (
          <span className="flex shrink-0 items-center gap-1 text-xs font-normal text-info-foreground">
            <ClockIcon className="size-3" />
            <SnoozeWakeLabel snoozedUntil={sharedWake} />
          </span>
        ) : null}
        {pullRequestCount > 0 ? (
          <span className="flex shrink-0 items-center gap-0.5 text-xs font-normal text-secondary-label tabular-nums">
            <PullRequestGlyph.pullRequest aria-hidden className="size-3" />
            <span aria-hidden>{pullRequestLabel}</span>
            <span className="sr-only">{gt`Pull requests: ${{ count: pullRequestLabel }}`}</span>
          </span>
        ) : null}
        <span
          className={cn(
            "flex min-w-3 justify-center text-xs font-normal text-secondary-label tabular-nums not-any-pointer-coarse:group-has-[[data-sidebar-action-for]:focus-visible]/thread-group:opacity-0 not-any-pointer-coarse:group-any-hover/thread-group:opacity-0",
            menuOpen && "not-any-pointer-coarse:opacity-0",
          )}
        >
          {headingLight?.mark ? (
            <>
              <ThreadLightMark mark={headingLight.mark} count={headingLight.count} />
              <span className="sr-only">{lightLabel(headingLight.mark, headingLight.count)}</span>
            </>
          ) : headingStatus ? (
            <span className={headingStatus.className}>
              <TopStatusIcon icon={headingStatus.icon} />
              <span className="sr-only">{headingStatus.label}</span>
            </span>
          ) : (
            <>
              {members.length}
              {props.outline.partial ? "+" : null}
            </>
          )}
        </span>
      </button>
      <Menu
        open={menuOpen}
        onOpenChange={(open) => {
          if (open) {
            setMenuPoint(null);
            prepareMenu();
          }
          setMenuOpen(open);
        }}
      >
        {/* Sits over the count, which hides while this shows. The open menu takes the hover. */}
        <span
          className={cn(
            "absolute top-1 right-0.5 bottom-0 flex items-center opacity-0 group-any-hover/thread-group:opacity-100 has-[:focus-visible]:opacity-100 any-pointer-coarse:opacity-100 sm:right-1",
            menuOpen && "opacity-100",
          )}
        >
          <MenuTrigger
            render={
              <Button
                data-sidebar-action-for={id}
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Group actions for ${{ name: group.name }}`}
              />
            }
          >
            <EllipsisIcon />
          </MenuTrigger>
        </span>
        <MenuPopup
          align={menuPoint ? "start" : "end"}
          {...(menuPoint
            ? {
                sideOffset: 0,
                anchor: {
                  getBoundingClientRect: () =>
                    DOMRect.fromRect({ x: menuPoint.x, y: menuPoint.y, width: 0, height: 0 }),
                },
              }
            : {})}
        >
          {destinations.length > 1 ? (
            <MenuSub>
              <MenuSubTrigger>
                <SquarePenIcon />
                <T>New thread in group</T>
              </MenuSubTrigger>
              <MenuSubPopup>
                {destinations.map(({ projectRef, projectLabel, environmentLabel }) => (
                  <MenuItem
                    key={`${projectRef.environmentId}:${projectRef.projectId}`}
                    onClick={() => props.onNewThread(projectRef)}
                  >
                    {projectLabel}
                    {environmentLabel ? <MenuItemDetail>{environmentLabel}</MenuItemDetail> : null}
                  </MenuItem>
                ))}
              </MenuSubPopup>
            </MenuSub>
          ) : (
            <MenuItem
              disabled={destinations.length === 0}
              onClick={() => {
                const [destination] = destinations;
                if (destination) props.onNewThread(destination.projectRef);
              }}
            >
              <SquarePenIcon />
              <T>New thread in group</T>
            </MenuItem>
          )}
          <MenuSeparator />
          {threadGroupPinnable(section) ? (
            <MenuItem disabled={!props.canPin} onClick={() => props.onPin(id)}>
              {section === "pinned" ? <PinOffIcon /> : <PinIcon />}
              {section === "pinned" ? <T>Unpin group</T> : <T>Pin group</T>}
            </MenuItem>
          ) : null}
          <MenuItem disabled={!props.canSettle} onClick={props.onSettle}>
            {settled ? <Undo2Icon /> : <CircleCheckIcon />}
            {settled ? <T>Reopen group</T> : <T>Settle group</T>}
          </MenuItem>
          {snoozed ? (
            <MenuItem disabled={!props.canSettle} onClick={props.onWake}>
              <AlarmClockOffIcon />
              <T>Wake group</T>
            </MenuItem>
          ) : (
            <MenuSub>
              <MenuSubTrigger
                disabled={
                  !props.canSettle || !members.every((t) => canSnooze(t, { now: snoozeGateNow }))
                }
              >
                <ClockIcon />
                <T>Snooze group</T>
              </MenuSubTrigger>
              <MenuSubPopup>
                {presets.map((preset) => (
                  <MenuItem
                    key={preset.id}
                    onClick={() => {
                      const choice = pickSnoozePreset(
                        presets,
                        preset.id,
                        props.timestampFormat,
                        environmentId,
                        m,
                      );
                      if (choice) props.onSnooze(choice);
                    }}
                  >
                    {preset.label}
                    <MenuItemDetail>{preset.whenLabel}</MenuItemDetail>
                  </MenuItem>
                ))}
                {presets.length ? <MenuSeparator /> : null}
                <MenuItem
                  onClick={async () => {
                    const choice = await requestCustomSnooze();
                    if (choice) props.onSnooze(choice);
                  }}
                >
                  <T>Custom…</T>
                </MenuItem>
              </MenuSubPopup>
            </MenuSub>
          )}
          <MenuSeparator />
          <MenuItem disabled={!props.canEdit} onClick={() => props.onEdit("rename")}>
            <PencilIcon />
            <T>Edit group</T>
          </MenuItem>
          <MenuItem disabled={!props.canEdit} onClick={() => props.onEdit("dissolve")}>
            <UngroupIcon />
            <T>Ungroup threads</T>
          </MenuItem>
        </MenuPopup>
      </Menu>
    </li>
  );
}
