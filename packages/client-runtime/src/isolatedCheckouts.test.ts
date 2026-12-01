import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts";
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

  it("sends the picked kind while offered, else the default", () => {
    const both = resolveEnvironmentIsolatedCheckouts(config({}, true));
    expect(checkoutKindToSend(both, "worktree")).toBe("worktree");
    expect(checkoutKindToSend(both, undefined)).toBe("workspace");

    const onlyWorktrees = resolveEnvironmentIsolatedCheckouts(
      config({ isolatedCheckouts: "worktree" }, true),
    );
    expect(effectiveCheckoutKind(onlyWorktrees, "workspace")).toBe("worktree");
  });
});
