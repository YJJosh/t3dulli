import type { ThreadMarkSetting } from "@t3tools/contracts/settings";
import { useGT } from "gt-react";

import { cn } from "~/lib/utils";
import type { ThreadMarkSettings } from "~/threadMarkSettings";
import { useUiStateStore } from "~/uiStateStore";
import { ThreadLightMark, ThreadMarkSwatch, useThreadMarkName } from "../ThreadLight";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { SidebarHeaderIconButton } from "./SidebarThreadHeader";

/** Threads at rest have no light, so the user cannot edit this one, only hide it. */
const IDLE_MARK: ThreadMarkSetting = { id: "idle", name: "", color: "gray", description: "" };

export interface ThreadFilterChoices {
  readonly colors: ReadonlyArray<ThreadMarkSetting>;
  readonly lights: ReadonlyArray<ThreadMarkSetting>;
}

/** What the filters offer: every machine's colors and lights, or none where they are off. */
export function resolveThreadFilterChoices(
  environments: Iterable<ThreadMarkSettings>,
): ThreadFilterChoices {
  const colors = new Map<string, ThreadMarkSetting>();
  const lights = new Map<string, ThreadMarkSetting>();
  const add = (into: Map<string, ThreadMarkSetting>, marks: ReadonlyArray<ThreadMarkSetting>) => {
    for (const mark of marks) if (!into.has(mark.id)) into.set(mark.id, mark);
  };
  for (const settings of environments) {
    if (settings.threadColorsEnabled) add(colors, settings.threadColors);
    if (settings.threadLightsEnabled) add(lights, settings.threadLights);
  }
  if (lights.size > 0) lights.set(IDLE_MARK.id, IDLE_MARK);
  return { colors: [...colors.values()], lights: [...lights.values()] };
}

/** One white shape while everything shows, else the shapes that still show, in their colors. */
function FilterGlyph(props: {
  readonly shape: "ball" | "square";
  readonly shown: ReadonlyArray<ThreadMarkSetting>;
  readonly allShown: boolean;
}) {
  const shape = props.shape === "ball" ? "rounded-full" : "rounded-xs";
  if (props.allShown) {
    return <span aria-hidden className={cn("size-3.5 bg-sidebar-foreground", shape)} />;
  }
  if (props.shown.length === 0) {
    return (
      <span
        aria-hidden
        className={cn("size-3.5 border border-dashed border-sidebar-foreground/60", shape)}
      />
    );
  }
  return (
    <span aria-hidden className="flex max-w-7 flex-wrap items-center justify-center gap-px">
      {props.shown.slice(0, 6).map((mark) => (
        <ThreadMarkSwatch
          key={mark.id}
          color={mark.color}
          shape={props.shape}
          className={cn(
            props.shown.length > 2 ? "size-2" : "size-3",
            mark.id === IDLE_MARK.id && "opacity-50",
          )}
        />
      ))}
    </span>
  );
}

function FilterMenu(props: {
  readonly label: string;
  readonly heading: string;
  readonly showAllLabel: string;
  readonly shape: "ball" | "square";
  readonly marks: ReadonlyArray<ThreadMarkSetting>;
  readonly hidden: ReadonlyArray<string>;
  readonly onChange: (hidden: string[]) => void;
}) {
  const markName = useThreadMarkName();
  const shown = props.marks.filter((mark) => !props.hidden.includes(mark.id));
  const allShown = shown.length === props.marks.length;
  return (
    <Menu>
      <MenuTrigger
        render={
          <SidebarHeaderIconButton
            label={props.label}
            tooltip={
              allShown ? (
                props.label
              ) : (
                <span className="flex flex-col gap-0.5">
                  <span>{props.label}</span>
                  {shown.map((mark) => (
                    <span key={mark.id} className="text-muted-foreground">
                      {markName(mark)}
                    </span>
                  ))}
                </span>
              )
            }
          >
            <FilterGlyph shape={props.shape} allShown={allShown} shown={shown} />
          </SidebarHeaderIconButton>
        }
      />
      <MenuPopup align="end">
        <MenuGroup>
          <MenuGroupLabel>{props.heading}</MenuGroupLabel>
          {props.marks.map((mark) => (
            <MenuCheckboxItem
              key={mark.id}
              checked={!props.hidden.includes(mark.id)}
              onCheckedChange={(checked) =>
                props.onChange(
                  checked
                    ? props.hidden.filter((candidate) => candidate !== mark.id)
                    : [...props.hidden, mark.id],
                )
              }
            >
              <span className="flex items-center gap-2.5">
                <span className="inline-flex size-4.5 shrink-0 items-center justify-center">
                  {props.shape === "ball" && mark.id !== IDLE_MARK.id ? (
                    <ThreadLightMark mark={mark} />
                  ) : (
                    <ThreadMarkSwatch
                      color={mark.color}
                      shape={props.shape}
                      className={mark.id === IDLE_MARK.id ? "size-3 opacity-50" : undefined}
                    />
                  )}
                </span>
                {markName(mark)}
              </span>
            </MenuCheckboxItem>
          ))}
        </MenuGroup>
        <MenuSeparator />
        <MenuItem disabled={allShown} closeOnClick={false} onClick={() => props.onChange([])}>
          {props.showAllLabel}
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

export function SidebarThreadFilters({ choices }: { readonly choices: ThreadFilterChoices }) {
  const gt = useGT();
  const hiddenLights = useUiStateStore((store) => store.sidebarHiddenThreadLights);
  const hiddenKinds = useUiStateStore((store) => store.sidebarHiddenThreadKinds);
  return (
    <>
      {choices.colors.length > 0 ? (
        <FilterMenu
          label={gt`Filter by thread color`}
          heading={gt`Thread colors`}
          showAllLabel={gt`Show all`}
          shape="square"
          marks={choices.colors}
          hidden={hiddenKinds}
          onChange={(hidden) => useUiStateStore.setState({ sidebarHiddenThreadKinds: hidden })}
        />
      ) : null}
      {choices.lights.length > 0 ? (
        <FilterMenu
          label={gt`Filter by light`}
          heading={gt`Lights`}
          showAllLabel={gt`Show all`}
          shape="ball"
          marks={choices.lights}
          hidden={hiddenLights}
          onChange={(hidden) => useUiStateStore.setState({ sidebarHiddenThreadLights: hidden })}
        />
      ) : null}
    </>
  );
}
