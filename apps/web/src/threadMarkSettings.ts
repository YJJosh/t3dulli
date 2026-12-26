import { isThreadLight, type ThreadLight } from "@t3tools/client-runtime/state/thread-light";
import { type ExecutionEnvironmentDescriptor } from "@t3tools/contracts/environment";
import { isThreadKind, type ThreadKind } from "@t3tools/contracts/orchestrationV2";
import {
  DEFAULT_THREAD_COLORS,
  DEFAULT_THREAD_LIGHTS,
  type ServerSettings,
  type ThreadMarkSetting,
} from "@t3tools/contracts/settings";
import { msg, type Msg } from "gt-react";

import type { MessageResolver } from "./i18n/messages";

export type ThreadMarkSettings = Pick<
  ServerSettings,
  "threadColorsEnabled" | "threadColors" | "threadLightsEnabled" | "threadLights"
>;

/** For a machine whose settings have not loaded. */
export const DEFAULT_THREAD_MARK_SETTINGS: ThreadMarkSettings = {
  threadColorsEnabled: true,
  threadColors: DEFAULT_THREAD_COLORS,
  threadLightsEnabled: true,
  threadLights: DEFAULT_THREAD_LIGHTS,
};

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

/** The name the user gave a color or light, else the built-in one. */
export function threadMarkName(
  mark: Pick<ThreadMarkSetting, "id" | "name">,
  resolve: MessageResolver,
): string {
  if (mark.name) return mark.name;
  if (isThreadKind(mark.id)) return resolve(THREAD_KIND_LABELS[mark.id]);
  if (isThreadLight(mark.id)) return resolve(THREAD_LIGHT_LABELS[mark.id]);
  return resolve(msg("Untitled"));
}

/** Older servers drop the lists. 0.1.17-dulli.2 keeps them but came before the capability. */
export const keepsThreadMarks = (environment: ExecutionEnvironmentDescriptor): boolean =>
  environment.capabilities.threadMarks === true || environment.serverVersion === "0.1.17-dulli.2";
