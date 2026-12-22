import {
  DEFAULT_THREAD_COLORS,
  DEFAULT_THREAD_LIGHTS,
  type ServerSettings,
} from "@t3tools/contracts";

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
