import {
  DEFAULT_THREAD_COLORS,
  DEFAULT_THREAD_LIGHTS,
  type ServerSettings,
  type ThreadMarkSetting,
} from "@t3tools/contracts/settings";
import { isThreadKind, type ThreadKind } from "@t3tools/contracts/orchestrationV2";

type MarkSettings = Pick<
  ServerSettings,
  "threadColorsEnabled" | "threadColors" | "threadLightsEnabled" | "threadLights"
>;

const singleLine = (value: string) => value.replaceAll(/\s+/g, " ").trim();

/** The user's own entries, which T3 cannot decide. One without a rule is for the user to set. */
const forAgents = (
  marks: ReadonlyArray<ThreadMarkSetting>,
  builtIn: ReadonlyArray<ThreadMarkSetting>,
) =>
  marks.flatMap((mark) => {
    const name = singleLine(mark.name);
    const rule = singleLine(mark.description);
    if (!name || !rule || builtIn.some((candidate) => candidate.id === mark.id)) return [];
    return [{ id: mark.id, name, rule }];
  });

const THREAD_KIND_NAMES: Record<ThreadKind, string> = {
  manager: "Manager",
  managed: "Managed",
  own: "Own",
  quick: "Quick question",
};

/** The built-in colors, which an agent sets only when the user asks. Lights show real state. */
const builtInColors = (colors: ReadonlyArray<ThreadMarkSetting>) =>
  colors.flatMap(({ id, name }) =>
    isThreadKind(id)
      ? [{ id, name: THREAD_KIND_NAMES[id], aliases: [id, singleLine(name)].filter(Boolean) }]
      : [],
  );

export interface AgentThreadMark {
  readonly id: string;
  readonly name: string;
  readonly aliases?: ReadonlyArray<string>;
}

/** The colors and lights an agent may put on a thread, or undefined when there are none. */
export function resolveAgentThreadMarks(settings: MarkSettings) {
  const colors = settings.threadColorsEnabled
    ? forAgents(settings.threadColors, DEFAULT_THREAD_COLORS)
    : [];
  const lights = settings.threadLightsEnabled
    ? forAgents(settings.threadLights, DEFAULT_THREAD_LIGHTS)
    : [];
  const builtIn = settings.threadColorsEnabled ? builtInColors(settings.threadColors) : [];
  if (colors.length + lights.length + builtIn.length === 0) return undefined;
  const all = [...settings.threadColors, ...settings.threadLights];
  return { colors, lights, builtIn, existingIds: new Set(all.map((mark) => mark.id)) };
}

type AgentThreadMarks = NonNullable<ReturnType<typeof resolveAgentThreadMarks>>;

/** Whether the user has entries that agents set by themselves. */
export const hasThreadMarkRules = (marks: AgentThreadMarks): boolean =>
  marks.colors.length + marks.lights.length > 0;

/** Each entry with its rule, as the instructions and the tool's description both list them. */
export function threadMarkRules(marks: AgentThreadMarks): string {
  const list = (heading: string, entries: AgentThreadMarks["colors"]) =>
    entries.length === 0
      ? []
      : [heading, ...entries.map((entry) => `- "${entry.name}": ${entry.rule}`)];
  return [...list("Colors:", marks.colors), ...list("Lights:", marks.lights)].join("\n");
}

export function buildThreadMarkInstructions(settings: MarkSettings): string | undefined {
  const marks = resolveAgentThreadMarks(settings);
  if (marks === undefined || !hasThreadMarkRules(marks)) return undefined;
  return [
    "<thread_marks>",
    "The user sorts threads by their own colors and lights, and counts on you to set them. In every turn, before your final reply, check this thread against each rule below and call `t3_thread_mark` once with the color and light that fit. When no rule fits, do not call it. A color stays until you clear it with `null`, so clear one that stopped fitting. A light ends with your turn, so set it again each time it fits. Do not mention any of this in your reply.",
    threadMarkRules(marks),
    "</thread_marks>",
  ].join("\n");
}
