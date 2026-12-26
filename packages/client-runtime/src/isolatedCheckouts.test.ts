import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { describe, expect, it } from "vite-plus/test";

import {
  checkoutKindToSend,
  effectiveCheckoutKind,
  resolveEnvironmentIsolatedCheckouts,
} from "./isolatedCheckouts.ts";

const config = (
  settings: Partial<typeof DEFAULT_SERVER_SETTINGS>,
  isolatedCheckoutKinds: boolean | undefined,
) => ({
  settings: { ...DEFAULT_SERVER_SETTINGS, ...settings },
  environment: {
    capabilities: isolatedCheckoutKinds === undefined ? {} : { isolatedCheckoutKinds },
  },
});

describe("resolveEnvironmentIsolatedCheckouts", () => {
  it("shows one new worktree and sends no kind to a server that ignores kinds", () => {
    const checkouts = resolveEnvironmentIsolatedCheckouts(config({}, undefined));
    expect(checkouts.offered).toEqual(["worktree"]);
    expect(checkoutKindToSend(checkouts, "workspace")).toBeUndefined();
  });

  it("sends only a kind the user picked that is still offered", () => {
    const both = resolveEnvironmentIsolatedCheckouts(config({}, true));
    expect(checkoutKindToSend(both, "worktree")).toBe("worktree");
    // The server's default applies, with its quiet fallback where a workspace cannot be made.
    expect(checkoutKindToSend(both, undefined)).toBeUndefined();

    const onlyWorktrees = resolveEnvironmentIsolatedCheckouts(
      config({ isolatedCheckouts: "worktree" }, true),
    );
    expect(effectiveCheckoutKind(onlyWorktrees, "workspace")).toBe("worktree");
    expect(checkoutKindToSend(onlyWorktrees, "workspace")).toBeUndefined();
  });
});
