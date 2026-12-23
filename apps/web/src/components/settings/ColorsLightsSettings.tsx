import {
  DEFAULT_THREAD_COLORS,
  DEFAULT_THREAD_LIGHTS,
  MAX_THREAD_MARK_DESCRIPTION,
  MAX_THREAD_MARK_NAME,
  MAX_THREAD_MARKS,
  type ThreadMarkSetting,
} from "@t3tools/contracts/settings";
import { Link } from "@tanstack/react-router";
import * as Equal from "effect/Equal";
import { msg, type Msg, T, useGT, useMessages, Var } from "gt-react";
import { ChevronDownIcon, PlusIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { cn, randomUUID } from "~/lib/utils";
import { PROJECT_ICON_COLORS } from "~/projectIconColors";
import { keepsThreadMarks } from "~/threadMarkSettings";
import { ThreadLightMark, ThreadMarkSwatch, useThreadMarkName } from "../ThreadLight";
import { Button } from "../ui/button";
import { settingsScopeEnvironmentLabel } from "./settingsScopeAxis";
import { DraftInput } from "../ui/draft-input";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { ScopedSwitch } from "./ScopedSwitch";
import { SettingsScopeWithout, useSettingsScope } from "./SettingsScopeContext";
import {
  SettingResetButton,
  SettingsPageContainer,
  SettingsRow,
  useSettingsControlLock,
  SettingsSection,
} from "./settingsLayout";
import { type SettingsSearchItemId, useSearchableSetting } from "./settingsSearch";
import {
  useScopedSettings,
  useScopedSettingsMixed,
  useUpdateScopedSettings,
} from "./useScopedSettings";

type Shape = "ball" | "square";

const BUILT_IN_RULES: Readonly<Record<string, string | Msg>> = {
  manager: msg("The thread started other threads and still manages them."),
  managed: msg("Another thread started it and answers for it."),
  own: msg("You started the thread, or took it over."),
  quick: msg("You marked the thread as a quick question."),
  blocked: msg("The agent has stopped until you answer."),
  asking: msg("The agent keeps working, and something needs you. The number says how many things."),
  working: msg("The agent is working and needs nothing from you."),
  done: msg("The agent finished, and you have not opened the thread since."),
  failed: msg("The last run failed or hit a usage limit."),
  offline: msg("The thread's machine is not connected."),
};

export function ColorsLightsSettings() {
  const gt = useGT();
  const { connectedEnvironments } = useSettingsScope();
  const outdated = connectedEnvironments.filter(
    ({ serverConfig }) => serverConfig !== null && !keepsThreadMarks(serverConfig.environment),
  );
  const excluded = new Set(outdated.map(({ environmentId }) => environmentId));
  const lists = (
    <>
      <SettingsSection title={gt`Thread colors`} hideTitle>
        <ThreadMarksRow
          settingId="thread-colors"
          shape="square"
          enabledKey="threadColorsEnabled"
          listKey="threadColors"
          defaults={DEFAULT_THREAD_COLORS}
          description={gt`The color behind a thread in the sidebar says what the thread is for.`}
          newName={gt`New color`}
          addLabel={gt`Add color`}
          resetLabel={gt`Reset thread colors to default`}
        />
      </SettingsSection>
      <SettingsSection title={gt`Thread lights`} hideTitle>
        <ThreadMarksRow
          settingId="thread-lights"
          shape="ball"
          enabledKey="threadLightsEnabled"
          listKey="threadLights"
          defaults={DEFAULT_THREAD_LIGHTS}
          description={gt`The light on a thread in the sidebar says how it is going. Off names each status in words.`}
          newName={gt`New light`}
          addLabel={gt`Add light`}
          resetLabel={gt`Reset thread lights to default`}
        />
      </SettingsSection>
    </>
  );
  return (
    <SettingsPageContainer>
      {outdated.length === 0 ? null : (
        <SettingsSection title={gt`Update needed`} hideTitle>
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <p className="min-w-0 flex-1 text-sm text-muted-foreground">
              <T>
                T3 Code is too old for colors and lights on{" "}
                <Var>
                  {outdated
                    .map((environment) =>
                      settingsScopeEnvironmentLabel(environment, connectedEnvironments),
                    )
                    .join(", ")}
                </Var>
                . Changes here are not saved there until you update it.
              </T>
            </p>
            <Button render={<Link to="/settings/connections" />} variant="outline" size="sm">
              <T>Open Environments</T>
            </Button>
          </div>
        </SettingsSection>
      )}
      {outdated.length > 0 && outdated.length === connectedEnvironments.length ? null : (
        <SettingsScopeWithout excluded={excluded}>{lists}</SettingsScopeWithout>
      )}
    </SettingsPageContainer>
  );
}

function ThreadMarksRow(props: {
  readonly settingId: SettingsSearchItemId;
  readonly shape: Shape;
  readonly enabledKey: "threadColorsEnabled" | "threadLightsEnabled";
  readonly listKey: "threadColors" | "threadLights";
  readonly defaults: ReadonlyArray<ThreadMarkSetting>;
  readonly description: string;
  readonly newName: string;
  readonly addLabel: string;
  readonly resetLabel: string;
}) {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const listMixed = useScopedSettingsMixed([props.listKey]);
  const { targets, connectedEnvironments } = useSettingsScope();
  const listOf = (target: (typeof targets)[number]) => target.settings[props.listKey];
  const labelOf = (target: (typeof targets)[number]) => {
    const environment = connectedEnvironments.find(
      ({ environmentId }) => environmentId === target.environmentId,
    );
    return environment
      ? settingsScopeEnvironmentLabel(environment, connectedEnvironments)
      : target.label;
  };
  const differentLists = targets.filter(
    (target) => targets.find((other) => Equal.equals(listOf(other), listOf(target))) === target,
  );
  const settingKeys = [props.enabledKey, props.listKey] as const;
  const { writable } = useSettingsControlLock({ serverScoped: true, settingKeys });
  const enabled = settings[props.enabledKey];
  const marks = settings[props.listKey];
  const save = (next: ReadonlyArray<ThreadMarkSetting>) =>
    updateSettings({ [props.listKey]: next });
  return (
    <SettingsRow
      serverScoped
      settingKeys={settingKeys}
      {...searchableSetting(props.settingId)}
      description={props.description}
      resetAction={
        !listMixed && Equal.equals(marks, props.defaults) ? null : (
          <SettingResetButton ariaLabel={props.resetLabel} onClick={() => save(props.defaults)} />
        )
      }
      control={
        <ScopedSwitch
          settingKeys={[props.enabledKey]}
          checked={enabled}
          onCheckedChange={(checked) => updateSettings({ [props.enabledKey]: Boolean(checked) })}
          aria-label={searchableSetting(props.settingId).title}
        />
      }
    >
      {!enabled ? null : listMixed ? (
        <div className="flex flex-col gap-2 pt-3 pb-2">
          <p className="text-xs text-muted-foreground">
            {gt`Your environments have different lists. Use one of them everywhere, choose one environment above to edit only its list, or reset to use the defaults everywhere.`}
          </p>
          <div inert={!writable} className={cn("flex flex-wrap gap-2", !writable && "opacity-64")}>
            {differentLists.map((target) => (
              <Button
                key={target.environmentId}
                variant="outline"
                size="sm"
                onClick={() => save(listOf(target))}
              >
                {gt`Use the list from ${{ environment: labelOf(target) }}`}
              </Button>
            ))}
          </div>
        </div>
      ) : (
        <div inert={!writable} className={writable ? undefined : "opacity-64"}>
          <ThreadMarkList
            shape={props.shape}
            marks={marks}
            defaults={props.defaults}
            newName={props.newName}
            addLabel={props.addLabel}
            onChange={save}
          />
        </div>
      )}
    </SettingsRow>
  );
}

function ThreadMarkList(props: {
  readonly shape: Shape;
  readonly marks: ReadonlyArray<ThreadMarkSetting>;
  readonly defaults: ReadonlyArray<ThreadMarkSetting>;
  readonly newName: string;
  readonly addLabel: string;
  readonly onChange: (marks: ReadonlyArray<ThreadMarkSetting>) => void;
}) {
  const { marks, defaults, onChange } = props;
  const markName = useThreadMarkName();
  const [addedId, setAddedId] = useState<string | null>(null);
  const removed = defaults.filter((mark) => !marks.some((candidate) => candidate.id === mark.id));
  const isFull = marks.length >= MAX_THREAD_MARKS;
  // Agents pick an entry by its name.
  const uniqueName = (name: string, id: string) => {
    const taken = new Set(
      marks.filter((mark) => mark.id !== id).map((mark) => markName(mark).toLowerCase()),
    );
    let unique = name;
    for (let copy = 2; taken.has(unique.toLowerCase()); copy++)
      unique = `${name.slice(0, MAX_THREAD_MARK_NAME - 3).trimEnd()} ${copy}`;
    return unique;
  };
  const addNew = () => {
    const id = `custom-${randomUUID().slice(0, 8)}`;
    const color =
      PROJECT_ICON_COLORS.find(({ value }) => !marks.some((mark) => mark.color === value))?.value ??
      "gray";
    setAddedId(id);
    onChange([...marks, { id, name: uniqueName(props.newName, id), color, description: "" }]);
  };
  // A built-in one goes back to its usual place, before the user's own.
  const addBack = (mark: ThreadMarkSetting) => {
    const next = [...marks, mark];
    onChange([
      ...defaults.flatMap(({ id }) => next.find((candidate) => candidate.id === id) ?? []),
      ...next.filter(({ id }) => !defaults.some((candidate) => candidate.id === id)),
    ]);
  };
  const addButton = (
    <Button
      variant="ghost-muted"
      size="compact"
      disabled={isFull}
      onClick={removed.length === 0 ? addNew : undefined}
    >
      <PlusIcon />
      {props.addLabel}
    </Button>
  );
  return (
    <div className="flex flex-col gap-4 pt-3 pb-2">
      <ul className="flex flex-col gap-4">
        {marks.map((mark) => (
          <ThreadMarkItem
            key={mark.id}
            shape={props.shape}
            mark={mark}
            builtIn={defaults.some((candidate) => candidate.id === mark.id)}
            justAdded={mark.id === addedId}
            newName={props.newName}
            uniqueName={uniqueName}
            onChange={(next) =>
              onChange(marks.map((candidate) => (candidate.id === mark.id ? next : candidate)))
            }
            onRemove={() => onChange(marks.filter((candidate) => candidate.id !== mark.id))}
          />
        ))}
      </ul>
      <div>
        {removed.length === 0 ? (
          addButton
        ) : (
          <Menu>
            <MenuTrigger render={addButton} />
            <MenuPopup align="start">
              {removed.map((mark) => (
                <MenuItem key={mark.id} onClick={() => addBack(mark)}>
                  <MarkSample shape={props.shape} mark={mark} />
                  {markName(mark)}
                </MenuItem>
              ))}
              <MenuSeparator />
              <MenuItem onClick={addNew}>
                <PlusIcon />
                {props.newName}
              </MenuItem>
            </MenuPopup>
          </Menu>
        )}
      </div>
    </div>
  );
}

function MarkSample({ shape, mark }: { readonly shape: Shape; readonly mark: ThreadMarkSetting }) {
  return (
    <span className="inline-flex size-4.5 shrink-0 items-center justify-center">
      {shape === "ball" ? (
        <ThreadLightMark mark={mark} />
      ) : (
        <ThreadMarkSwatch color={mark.color} shape="square" className="size-4" />
      )}
    </span>
  );
}

function ThreadMarkItem(props: {
  readonly shape: Shape;
  readonly mark: ThreadMarkSetting;
  readonly builtIn: boolean;
  readonly justAdded: boolean;
  readonly newName: string;
  readonly uniqueName: (name: string, id: string) => string;
  readonly onChange: (mark: ThreadMarkSetting) => void;
  readonly onRemove: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const markName = useThreadMarkName();
  const { mark, builtIn, onChange } = props;
  const name = markName(mark);
  const builtInName = markName({ ...mark, name: "" });
  const rule = BUILT_IN_RULES[mark.id];
  return (
    <li className="flex items-start gap-2">
      <MarkColorPicker
        label={gt`Color of ${{ name }}`}
        shape={props.shape}
        mark={mark}
        onPick={(color) => onChange({ ...mark, color })}
      />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <DraftInput
          size="sm"
          className="max-w-72"
          aria-label={gt`Name of ${{ name }}`}
          maxLength={MAX_THREAD_MARK_NAME}
          autoFocus={props.justAdded}
          value={name}
          onCommit={(value) => {
            // A translated built-in name can be longer than one that saves.
            const typed = value.replaceAll(/\s+/g, " ").trim();
            // Saved empty, a built-in name keeps following the app's language.
            const kept = builtIn && typed === builtInName ? "" : typed;
            const next = kept.slice(0, MAX_THREAD_MARK_NAME) || (builtIn ? "" : props.newName);
            onChange({ ...mark, name: next && props.uniqueName(next, mark.id) });
          }}
        />
        {builtIn && rule ? (
          <p className="text-xs text-muted-foreground">{m(rule)}</p>
        ) : (
          <>
            <DraftInput
              size="sm"
              aria-label={gt`When to use ${{ name }}`}
              maxLength={MAX_THREAD_MARK_DESCRIPTION}
              placeholder={gt`When should a thread get this? For example: it fixes a bug`}
              value={mark.description}
              onCommit={(next) => onChange({ ...mark, description: next.trim() })}
            />
            <p className="text-xs text-muted-foreground">
              {mark.description ? (
                <T>
                  Agents set this when the description fits. You can also set it in a thread's menu.
                </T>
              ) : (
                <T>Without a description, only you set this, in a thread's menu.</T>
              )}
            </p>
          </>
        )}
      </div>
      <Button
        variant="ghost-muted"
        size="icon-sm"
        aria-label={gt`Remove ${{ name }}`}
        onClick={props.onRemove}
      >
        <XIcon />
      </Button>
    </li>
  );
}

function MarkColorPicker(props: {
  readonly label: string;
  readonly shape: Shape;
  readonly mark: ThreadMarkSetting;
  readonly onPick: (color: ThreadMarkSetting["color"]) => void;
}) {
  const m = useMessages();
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button variant="outline" size="sm" aria-label={props.label}>
            <MarkSample shape={props.shape} mark={props.mark} />
            <ChevronDownIcon />
          </Button>
        }
      />
      <PopoverPopup align="start" padding="compact">
        <div className="grid grid-cols-6" role="group" aria-label={props.label}>
          {PROJECT_ICON_COLORS.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-label={m(option.label)}
              aria-pressed={props.mark.color === option.value}
              className="flex size-7 cursor-pointer items-center justify-center rounded-md outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              onClick={() => {
                setOpen(false);
                if (option.value !== props.mark.color) props.onPick(option.value);
              }}
            >
              <ThreadMarkSwatch
                color={option.value}
                shape={props.shape}
                className={cn(
                  "size-4",
                  props.mark.color === option.value &&
                    "ring-2 ring-foreground/80 ring-offset-2 ring-offset-popover",
                )}
              />
            </button>
          ))}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
