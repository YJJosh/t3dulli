import {
  THREAD_KINDS,
  THREAD_LIGHTS,
  type ThreadKind,
  type ThreadLight,
} from "@t3tools/client-runtime/state/thread-light";
import { useGT, useMessages, type Msg } from "gt-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import { useUiStateStore } from "~/uiStateStore";
import {
  THREAD_KIND_LABELS,
  THREAD_KIND_SWATCH_CLASSES,
  THREAD_LIGHT_DOT_CLASSES,
  THREAD_LIGHT_LABELS,
  ThreadLightMark,
} from "../ThreadLight";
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

/** One white shape while everything shows, else the shapes that still show, in their colors. */
function FilterGlyph(props: {
  readonly shape: "ball" | "square";
  readonly shownClasses: ReadonlyArray<string>;
  readonly allShown: boolean;
}) {
  const shape = props.shape === "ball" ? "rounded-full" : "rounded-xs";
  if (props.allShown) {
    return <span aria-hidden className={cn("size-3.5 bg-sidebar-foreground", shape)} />;
  }
  if (props.shownClasses.length === 0) {
    return (
      <span
        aria-hidden
        className={cn("size-3.5 border border-dashed border-sidebar-foreground/60", shape)}
      />
    );
  }
  return (
    <span aria-hidden className="flex max-w-7 flex-wrap items-center justify-center gap-px">
      {props.shownClasses.map((className) => (
        <span
          key={className}
          className={cn(
            "shrink-0",
            props.shownClasses.length > 2 ? "size-2" : "size-3",
            shape,
            className,
          )}
        />
      ))}
    </span>
  );
}

function FilterMenu<Value extends string>(props: {
  readonly label: string;
  readonly heading: string;
  readonly showAllLabel: string;
  readonly shape: "ball" | "square";
  readonly values: ReadonlyArray<Value>;
  readonly hidden: ReadonlyArray<Value>;
  readonly labels: Record<Value, string | Msg>;
  readonly shapeClasses: Record<Value, string>;
  readonly icons: Record<Value, ReactNode>;
  readonly onChange: (hidden: Value[]) => void;
}) {
  const m = useMessages();
  const shown = props.values.filter((value) => !props.hidden.includes(value));
  const allShown = shown.length === props.values.length;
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
                  {shown.map((value) => (
                    <span key={value} className="text-muted-foreground">
                      {m(props.labels[value])}
                    </span>
                  ))}
                </span>
              )
            }
          >
            <FilterGlyph
              shape={props.shape}
              allShown={allShown}
              shownClasses={shown.map((value) => props.shapeClasses[value])}
            />
          </SidebarHeaderIconButton>
        }
      />
      <MenuPopup align="end">
        <MenuGroup>
          <MenuGroupLabel>{props.heading}</MenuGroupLabel>
          {props.values.map((value) => (
            <MenuCheckboxItem
              key={value}
              checked={!props.hidden.includes(value)}
              onCheckedChange={(checked) =>
                props.onChange(
                  checked
                    ? props.hidden.filter((candidate) => candidate !== value)
                    : [...props.hidden, value],
                )
              }
            >
              <span className="flex items-center gap-2.5">
                <span className="inline-flex size-4.5 shrink-0 items-center justify-center">
                  {props.icons[value]}
                </span>
                {m(props.labels[value])}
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

const kindIcon = (kind: ThreadKind) => (
  <span aria-hidden className={cn("size-3.5 rounded-xs", THREAD_KIND_SWATCH_CLASSES[kind])} />
);
const THREAD_KIND_ICONS: Record<ThreadKind, ReactNode> = {
  manager: kindIcon("manager"),
  managed: kindIcon("managed"),
  own: kindIcon("own"),
  quick: kindIcon("quick"),
};

const THREAD_LIGHT_ICONS: Record<ThreadLight, ReactNode> = {
  blocked: <ThreadLightMark light="blocked" />,
  asking: <ThreadLightMark light="asking" />,
  working: <ThreadLightMark light="working" />,
  done: <ThreadLightMark light="done" />,
  failed: <ThreadLightMark light="failed" />,
  offline: <ThreadLightMark light="offline" />,
  idle: <span aria-hidden className={cn("size-3 rounded-full", THREAD_LIGHT_DOT_CLASSES.idle)} />,
};

export function SidebarThreadFilters() {
  const gt = useGT();
  const hiddenLights = useUiStateStore((store) => store.sidebarHiddenThreadLights);
  const hiddenKinds = useUiStateStore((store) => store.sidebarHiddenThreadKinds);
  return (
    <>
      <FilterMenu<ThreadKind>
        label={gt`Filter by thread color`}
        heading={gt`Thread colors`}
        showAllLabel={gt`Show all`}
        shape="square"
        values={THREAD_KINDS}
        hidden={hiddenKinds}
        labels={THREAD_KIND_LABELS}
        shapeClasses={THREAD_KIND_SWATCH_CLASSES}
        icons={THREAD_KIND_ICONS}
        onChange={(hidden) => useUiStateStore.setState({ sidebarHiddenThreadKinds: hidden })}
      />
      <FilterMenu<ThreadLight>
        label={gt`Filter by light`}
        heading={gt`Lights`}
        showAllLabel={gt`Show all`}
        shape="ball"
        values={THREAD_LIGHTS}
        hidden={hiddenLights}
        labels={THREAD_LIGHT_LABELS}
        shapeClasses={THREAD_LIGHT_DOT_CLASSES}
        icons={THREAD_LIGHT_ICONS}
        onChange={(hidden) => useUiStateStore.setState({ sidebarHiddenThreadLights: hidden })}
      />
    </>
  );
}
