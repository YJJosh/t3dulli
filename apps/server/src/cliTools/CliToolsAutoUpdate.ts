import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as KeepAwake from "../background/KeepAwake.ts";
import { machineHasWork } from "../provider/providerMaintenanceCommandCoordinator.ts";
import { forkParked } from "../serverActivation.ts";
import * as Settings from "../serverSettings.ts";
import * as CliTools from "./CliTools.ts";

const sweep = Effect.gen(function* () {
  const settings = yield* (yield* Settings.ServerSettingsService).getSettings;
  if (!settings.autoUpdateCliTools || !settings.enableProviderUpdateChecks) return;
  const tools = yield* CliTools.CliTools;
  for (const tool of yield* tools.list({})) {
    if (!tool.updateAvailable || tool.change !== "update") continue;
    // Agents run both tools, on this server and on others on the same machine.
    if ((yield* KeepAwake.hasProviderWork) || (yield* machineHasWork())) return;
    yield* tools.update({ tool: tool.id });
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
