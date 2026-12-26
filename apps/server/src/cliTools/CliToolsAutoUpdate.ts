import type { CliToolId } from "@t3tools/contracts/cliTools";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as KeepAwake from "../background/KeepAwake.ts";
import { machineHasWork } from "../provider/providerMaintenanceCommandCoordinator.ts";
import { forkParked } from "../serverActivation.ts";
import * as Settings from "../serverSettings.ts";
import * as CliTools from "./CliTools.ts";

const RETRY_MS = Duration.toMillis("1 day");
/** The version of each tool that failed to install, so a broken install is not run every sweep. */
const failures = new Map<CliToolId, { readonly version: string | null; readonly at: number }>();

const sweep = Effect.gen(function* () {
  const serverSettings = yield* Settings.ServerSettingsService;
  const context = yield* Effect.context<Effect.Services<typeof KeepAwake.hasProviderWork>>();
  // Agents run both tools, on this server and on others on the same machine.
  const mayUpdate = Effect.gen(function* () {
    const settings = yield* serverSettings.getSettings;
    if (!settings.autoUpdateCliTools || !settings.enableProviderUpdateChecks) return false;
    return !(yield* KeepAwake.hasProviderWork) && !(yield* machineHasWork());
  }).pipe(
    Effect.orElseSucceed(() => false),
    Effect.provide(context),
  );
  if (!(yield* mayUpdate)) return;
  const tools = yield* CliTools.CliTools;
  for (const tool of yield* tools.list({})) {
    if (!tool.updateAvailable || tool.change !== "update") continue;
    const now = yield* Clock.currentTimeMillis;
    const failure = failures.get(tool.id);
    if (failure?.version === tool.latestVersion && now - failure.at < RETRY_MS) continue;
    yield* tools.update({ tool: tool.id }, mayUpdate).pipe(
      Effect.catch((cause) => {
        failures.set(tool.id, { version: tool.latestVersion, at: now });
        return Effect.logWarning("CLI tool auto-update failed", { tool: tool.id, cause });
      }),
    );
  }
});

export const layer = Layer.effectDiscard(
  Effect.sleep("5 minutes").pipe(
    Effect.andThen(
      sweep.pipe(
        Effect.catchCause((cause) => Effect.logWarning("CLI tool auto-update failed", { cause })),
        Effect.andThen(Effect.sleep("30 minutes")),
        Effect.forever,
      ),
    ),
    forkParked,
  ),
);
