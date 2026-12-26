import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProfileCatalog } from "@t3tools/contracts/profiles";
import type { ServerProvider } from "@t3tools/contracts/server";

const EFFORT_OPTION_IDS: Partial<Record<string, string>> = {
  claudeAgent: "effort",
  codex: "reasoningEffort",
  muse: "reasoningEffort",
  pi: "thinking",
};

export function supportsProfiles(driver: string): boolean {
  return [
    "claudeAgent",
    "codex",
    "muse",
    "pi",
    "acpRegistry",
    "antigravity",
    "cursor",
    "kiro",
    "fx",
  ].includes(driver);
}

export function selectProfile(
  current: ModelSelection,
  id: string | null,
  profile: ProfileCatalog["profiles"][string] | undefined,
  providers: ReadonlyArray<Pick<ServerProvider, "instanceId" | "driver" | "models">>,
): { selection: ModelSelection; notice?: string } {
  if (id === null) return { selection: { ...current, profileId: null } };
  if (profile === undefined || profile.warning) return { selection: current };
  const named = profile.provider;
  const exact = providers.find((provider) => provider.instanceId === named);
  // Portable instance ids use the driver's id as a prefix, e.g. claudeAgent-lean.
  const fallback =
    named && !exact
      ? providers.find(
          (provider) =>
            String(provider.instanceId) === String(provider.driver) &&
            (named.startsWith(`${provider.driver}-`) || named.startsWith(`${provider.driver}_`)),
        )
      : undefined;
  const provider = exact ?? fallback;
  const instanceId = provider?.instanceId ?? current.instanceId;
  const model =
    profile.model ??
    (instanceId === current.instanceId
      ? current.model
      : (provider?.models[0]?.slug ?? current.model));
  const target = provider ?? providers.find((entry) => entry.instanceId === instanceId);
  // ACP agents name their reasoning control themselves, such as Antigravity's `thinking_level`.
  const reasoning = target?.models
    .find((entry) => entry.slug === model || entry.aliases?.includes(model))
    ?.capabilities?.optionDescriptors?.find(
      (descriptor) => descriptor.type === "select" && descriptor.role === "reasoning",
    );
  const effortId = reasoning?.id ?? (target ? EFFORT_OPTION_IDS[target.driver] : undefined);
  const options = instanceId === current.instanceId ? (current.options ?? []) : [];
  return {
    selection: {
      ...current,
      profileId: id,
      instanceId,
      model,
      options,
      ...(profile.effort && effortId
        ? {
            options: [
              ...options.filter((option) => option.id !== effortId),
              { id: effortId, value: profile.effort },
            ],
          }
        : {}),
    },
    ...(named && !exact
      ? {
          notice: `Provider ${named} is not installed here. Using ${instanceId}; check the model before sending.`,
        }
      : {}),
  };
}

/** The profile list a selection resolves against; `defaultId` is what an unset profile follows. */
export interface ProfileSource {
  readonly profiles: ProfileCatalog["profiles"];
  readonly defaultId: string | null | undefined;
  readonly providers: ReadonlyArray<Pick<ServerProvider, "instanceId" | "driver" | "models">>;
}

/**
 * The selection a new thread starts with once its profile is read. `null` means no profile and
 * stays; unset follows the default. `keepModel` takes only the profile id, not its model.
 */
export function applyProfile(
  current: ModelSelection,
  source: ProfileSource,
  { keepModel }: { readonly keepModel: boolean },
): ModelSelection {
  // With no default the selection stays unset: a null would pass on to launches as "No profile".
  const id = current.profileId === undefined ? source.defaultId : current.profileId;
  if (!id) return current;
  const profile = Object.hasOwn(source.profiles, id) ? source.profiles[id] : undefined;
  const picked = selectProfile(current, id, profile, source.providers).selection;
  const selection =
    keepModel && picked.profileId ? { ...current, profileId: picked.profileId } : picked;
  const driver = source.providers.find(
    (provider) => provider.instanceId === selection.instanceId,
  )?.driver;
  return driver !== undefined && supportsProfiles(driver) ? selection : current;
}

/** Menu id for following the default profile; profile names cannot start with "_". */
export const DEFAULT_PROFILE_CHOICE = "__default__";

/** Replaces the selection's profile; unset follows the default. */
export function withProfileChoice(
  { profileId: _replaced, ...model }: ModelSelection,
  profileId: ModelSelection["profileId"],
): ModelSelection {
  return profileId === undefined ? model : { ...model, profileId };
}

/**
 * A scheduled task's profile as its form shows it. `profileId` is the form's own choice and wins
 * over the one in `selection`. Runs read the profile again, so a model it names is not editable.
 */
export function scheduledTaskProfile(
  input: ProfileSource & {
    readonly selection: ModelSelection;
    readonly profileId: ModelSelection["profileId"];
    readonly createdByAgent: boolean;
  },
) {
  const saved = withProfileChoice(input.selection, input.profileId);
  const apply = (selection: ModelSelection) =>
    applyProfile(selection, input, { keepModel: input.createdByAgent });
  const providerOf = (selection: ModelSelection) =>
    input.providers.find((provider) => provider.instanceId === selection.instanceId);
  const usesProfiles = (selection: ModelSelection) => {
    const driver = providerOf(selection)?.driver;
    return driver !== undefined && supportsProfiles(driver);
  };
  const applied = apply(saved);
  const supported = usesProfiles(applied);
  const id = applied.profileId ?? null;
  const profile =
    supported && id !== null && !input.createdByAgent && Object.hasOwn(input.profiles, id)
      ? input.profiles[id]
      : undefined;
  return {
    saved,
    // Profiles may name a model by an alias, which the model pickers do not know.
    shown: {
      ...applied,
      model:
        providerOf(applied)?.models.find((model) => model.aliases?.includes(applied.model))?.slug ??
        applied.model,
    },
    supported,
    // A profile can move the task to a provider that uses profiles, and "No profile" moves it back.
    selectable:
      usesProfiles(saved) ||
      Object.keys(input.profiles).some((name) =>
        usesProfiles(apply(withProfileChoice(saved, name))),
      ),
    choice: saved.profileId === undefined ? DEFAULT_PROFILE_CHOICE : (id ?? ""),
    setsModel:
      profile !== undefined &&
      !profile.warning &&
      (profile.provider !== undefined || profile.model !== undefined),
    setsEffort: profile !== undefined && !profile.warning && profile.effort !== undefined,
  };
}
