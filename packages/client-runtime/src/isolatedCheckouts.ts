import {
  type ExecutionEnvironmentCapabilities,
  type IsolatedCheckoutKind,
} from "@t3tools/contracts/environment";
import {
  resolveIsolatedCheckouts,
  type IsolatedCheckoutChoice,
  type ServerSettings,
} from "@t3tools/contracts/settings";

export interface EnvironmentIsolatedCheckouts extends IsolatedCheckoutChoice {
  /** False for a server that makes one kind whatever a client asks: it shows one "New worktree" and sends no kind. */
  readonly honorsKind: boolean;
}

const LEGACY: EnvironmentIsolatedCheckouts = {
  offered: ["worktree"],
  defaultKind: "worktree",
  honorsKind: false,
};

/** The new isolated checkouts an environment offers, from its server config. */
export function resolveEnvironmentIsolatedCheckouts(
  serverConfig:
    | {
        readonly settings: Pick<ServerSettings, "isolatedCheckouts" | "useWorklerForNewWorkspaces">;
        readonly environment: {
          readonly capabilities: Pick<ExecutionEnvironmentCapabilities, "isolatedCheckoutKinds">;
        };
      }
    | null
    | undefined,
): EnvironmentIsolatedCheckouts {
  if (serverConfig?.environment.capabilities.isolatedCheckoutKinds !== true) return LEGACY;
  return { ...resolveIsolatedCheckouts(serverConfig.settings), honorsKind: true };
}

/** The kind a new checkout gets: the picked one while still offered, else the default. */
export function effectiveCheckoutKind(
  checkouts: EnvironmentIsolatedCheckouts,
  picked: IsolatedCheckoutKind | undefined,
): IsolatedCheckoutKind {
  return picked !== undefined && checkouts.offered.includes(picked)
    ? picked
    : checkouts.defaultKind;
}

/** What a launch sends: a kind the user picked that is still offered; otherwise the server's default applies. */
export function checkoutKindToSend(
  checkouts: EnvironmentIsolatedCheckouts,
  picked: IsolatedCheckoutKind | undefined,
): IsolatedCheckoutKind | undefined {
  return checkouts.honorsKind && picked !== undefined && checkouts.offered.includes(picked)
    ? picked
    : undefined;
}
