import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ContextMenuItem } from "@t3tools/contracts/ipc";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { ThreadActionMenuId } from "../components/threadActionMenu.logic";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

const state = vi.hoisted(() => ({
  granted: new Set<string>(),
  effects: [] as string[],
  latestRun: null as { readonly status: string; readonly completedAt: string | null } | null,
  completed: deferred<void>(),
  show: vi.fn<
    (
      items: ReadonlyArray<ContextMenuItem<string>>,
      position: { x: number; y: number },
    ) => Promise<string | null>
  >(),
  setupMenu: {
    items: [] as ReadonlyArray<ContextMenuItem<string>>,
    setupsByAction: new Map<string, unknown>(),
  },
  setupOpenedWith: null as unknown,
}));

function recordEffect(action: string) {
  state.effects.push(action);
  state.completed.resolve();
}

vi.mock("gt-react", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react")>();
  return { ...gt, useMessages: () => gt.mSource };
});
vi.mock("../components/customSnoozeDialogStore", () => ({
  requestCustomSnooze: async () => ({ snoozedUntil: "2099-01-02T00:00:00Z" }),
}));
vi.mock("../components/ThreadGroupDialog", () => ({
  joinableGroups: () => [],
  openThreadGroupDialog: vi.fn(),
  ungrouped: vi.fn(),
  useSetThreadGroups: () => vi.fn(),
}));
vi.mock("react", () => ({
  useCallback: (callback: unknown) => callback,
  useMemo: (factory: () => unknown) => factory(),
}));
vi.mock("../threadPopoutActions", () => ({ popOutThread: vi.fn() }));
vi.mock("@tanstack/react-router", () => ({
  useRouter: () => ({ navigate: async () => recordEffect("project-settings") }),
}));
vi.mock("../state/session", () => ({
  readEnvironmentScope: (environmentId: string, scope: string) =>
    scope === AuthOrchestrationOperateScope && state.granted.has(environmentId),
  readEnvironmentScopeDenied: (environmentId: string) => !state.granted.has(environmentId),
}));
vi.mock("../state/entities", () => ({
  readEnvironmentServerConfigLoaded: () => true,
  readEnvironmentServerConfig: () => undefined,
  readEnvironmentSupportsAutoSettleOptOut: () => true,
  readThreadShell: () => ({
    id: "thread",
    environmentId: "secondary",
    projectId: "project",
    title: "Thread",
    branch: "main",
    worktreePath: null,
    source: {},
    lineage: { relationshipToParent: null },
    runtime: null,
    latestRun: state.latestRun,
  }),
  readProjects: () => [{ id: "project", environmentId: "secondary" }],
}));
vi.mock("../state/threadWorkspace", () => ({
  openThreadWorkspaceDialog: () => recordEffect("move-workspace"),
  canMoveThreadWorkspace: ({ environmentId }: { environmentId: string }) =>
    state.granted.has(environmentId),
}));
vi.mock("../state/threadHandoff", () => ({
  openThreadHandoffDialog: () => {},
  readCanMoveThreads: () => false,
}));
vi.mock("../state/environments", () => ({
  usePrimaryEnvironmentId: () => "primary",
  readEnvironments: () => [],
}));
vi.mock("../commandPaletteBus", () => ({
  openCommandPalette: (detail: unknown) => {
    state.setupOpenedWith = detail;
    recordEffect("multi-repo-setup");
  },
}));
vi.mock("../multiRepoSetupMenu", () => ({
  buildMultiRepoProjectSetupMenu: () => state.setupMenu,
  isMultiRepoSetupMenuId: (id: string | null) => id?.startsWith("multi-repo-setup:") === true,
}));
vi.mock("../state/threads", () => ({ threadEnvironment: { updateMetadata: "metadata" } }));
vi.mock("../state/use-atom-command", () => ({
  useAtomCommand: () => async () => {
    recordEffect("metadata");
    return AsyncResult.success(undefined);
  },
}));
vi.mock("../localApi", () => ({
  readLocalApi: () => ({
    contextMenu: { show: state.show, close: () => {} },
    dialogs: {
      confirm: async () => {
        recordEffect("confirm");
        return false;
      },
    },
  }),
}));
vi.mock("@t3tools/client-runtime/state/project-grouping", () => ({
  deriveLogicalProjectKeyFromSettings: () => "project",
  derivePhysicalProjectKey: () => "project",
  selectProjectGroupingSettings: () => ({}),
}));
vi.mock("../sidebarProjectGrouping", () => ({
  buildPhysicalToLogicalProjectKeyMap: () => new Map(),
}));
vi.mock("../uiStateStore", () => ({
  useUiStateStore: (select: (store: unknown) => unknown) =>
    select({
      markThreadUnread: () => recordEffect("mark-unread"),
    }),
}));
vi.mock("../components/ui/toast", () => ({
  stackedThreadToast: (toast: unknown) => toast,
  toastManager: { add: () => state.completed.resolve() },
}));
vi.mock("../components/Sidebar.snooze", () => ({
  resolveSnoozePresets: () => [
    { id: "hour", label: "In 1 hour", whenLabel: "3 PM", snoozedUntil: "2099-01-01T00:00:00Z" },
  ],
  pickSnoozePreset: (presets: ReadonlyArray<{ readonly id: string }>, id: string) =>
    presets.find((preset) => preset.id === id),
  snoozeWakeDescription: () => "later",
}));
vi.mock("./useCopyToClipboard", () => ({
  useCopyToClipboard: () => ({ copyToClipboard: () => recordEffect("copy") }),
}));
vi.mock("./useHandleNewThread", () => ({
  useNewThreadHandler: () => async () => recordEffect("draft"),
}));
vi.mock("./useSettings", () => ({
  useClientSettings: (select: (settings: unknown) => unknown) =>
    select({
      confirmThreadDelete: true,
      confirmThreadArchive: true,
      timestampFormat: "12-hour",
    }),
}));
vi.mock("./useThreadActions", () => ({
  canTurnThreadIntoProject: () => false,
  useThreadActions: () =>
    Object.fromEntries(
      [
        "markThreadUnread",
        "settleThread",
        "unsettleThread",
        "snoozeThread",
        "unsnoozeThread",
        "pinThread",
        "confirmAndUnpinThread",
        "archiveThread",
        "deleteThread",
      ].map((action) => [
        action,
        async () => {
          recordEffect(action === "markThreadUnread" ? "mark-unread" : action);
          return AsyncResult.success(undefined);
        },
      ]),
    ),
}));

import { registerSettleAndAdvance, registerSnoozeAndAdvance } from "../settleAndAdvance";
import { useThreadActionMenu } from "./useThreadActionMenu";

const target = {
  environmentId: EnvironmentId.make("secondary"),
  threadId: ThreadId.make("thread"),
};
const position = { x: 10, y: 20 };
const createMenu = (options: { readonly onFind?: (threadRef: typeof target) => void } = {}) =>
  useThreadActionMenu({
    threadRef: target,
    projectCwd: "/project",
    onStartRename: () => recordEffect("rename"),
    onFind: options.onFind,
    canShareWithGuest: false,
  });

beforeEach(() => {
  state.granted = new Set(["primary"]);
  state.effects = [];
  state.latestRun = null;
  state.completed = deferred<void>();
  state.show.mockReset().mockResolvedValue(null);
  state.setupMenu = { items: [], setupsByAction: new Map() };
  state.setupOpenedWith = null;
});

describe("thread menu permissions", () => {
  it.each(["delete"] as const)("%s rechecks after the native menu closes", async (action) => {
    state.granted.add("secondary");
    const choice = deferred<ThreadActionMenuId | null>();
    state.show.mockReturnValue(choice.promise);
    createMenu().openMenu(position);
    state.granted.delete("secondary");
    choice.resolve(action);
    await state.completed.promise;
    expect(state.effects).toEqual([]);
  });

  it("offers multi-repo setup after Project settings and opens it in the palette", async () => {
    const intent = { environmentId: EnvironmentId.make("primary"), setup: { key: "k" } };
    state.setupMenu = {
      items: [{ id: "multi-repo-setup:primary", label: "Set up on Primary", icon: "folder" }],
      setupsByAction: new Map([["multi-repo-setup:primary", intent]]),
    };
    state.show.mockResolvedValue("multi-repo-setup:primary");
    createMenu().openMenu(position);
    await state.completed.promise;
    const ids = state.show.mock.calls[0]![0].map((item) => item.id);
    expect(ids.indexOf("multi-repo-setup:primary")).toBe(ids.indexOf("project-settings") + 1);
    expect(state.effects).toEqual(["multi-repo-setup"]);
    expect(state.setupOpenedWith).toEqual({ multiRepoSetup: intent });
  });
});

describe("thread menu settle", () => {
  it("settles through the sidebar so it can move to the next thread", async () => {
    state.granted.add("secondary");
    const settled: unknown[] = [];
    const unregister = registerSettleAndAdvance((threadRef) => {
      settled.push(threadRef);
      recordEffect("settle-and-advance");
    });
    state.show.mockResolvedValue("settle");
    createMenu().openMenu(position);
    await state.completed.promise;
    unregister();
    expect(state.effects).toEqual(["settle-and-advance"]);
    expect(settled).toEqual([target]);
  });

  it("settles in place when no sidebar is mounted", async () => {
    state.granted.add("secondary");
    state.show.mockResolvedValue("settle");
    createMenu().openMenu(position);
    await state.completed.promise;
    expect(state.effects).toEqual(["settleThread"]);
  });
});

describe("thread menu snooze", () => {
  it.each([
    ["snooze:hour", "2099-01-01T00:00:00Z"],
    ["snooze:custom", "2099-01-02T00:00:00Z"],
  ] as const)(
    "%s snoozes through the sidebar so it can move to the next thread",
    async (action, snoozedUntil) => {
      state.granted.add("secondary");
      const snoozed: unknown[] = [];
      const unregister = registerSnoozeAndAdvance((threadRef, choice) => {
        snoozed.push([threadRef, choice.snoozedUntil]);
        recordEffect("snooze-and-advance");
      });
      state.show.mockResolvedValue(action);
      createMenu().openMenu(position);
      await state.completed.promise;
      unregister();
      expect(state.effects).toEqual(["snooze-and-advance"]);
      expect(snoozed).toEqual([[target, snoozedUntil]]);
    },
  );

  it("snoozes in place when no sidebar is mounted", async () => {
    state.granted.add("secondary");
    state.show.mockResolvedValue("snooze:hour");
    createMenu().openMenu(position);
    await state.completed.promise;
    expect(state.effects).toEqual(["snoozeThread"]);
  });
});
