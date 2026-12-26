import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { DEFAULT_THREAD_LIGHTS } from "@t3tools/contracts/settings";
import { useGT } from "gt-react";

import { ThreadLightMark, useThreadMarkSettings } from "../ThreadLight";
import { InlineButton } from "../ui/button";
import { ComposerBanner } from "./ComposerBanner";

/** Heads the one place that holds every question and approval waiting on the user. */
export function ComposerNeedsYouHeader(props: {
  readonly environmentId: EnvironmentId;
  readonly stopped: boolean;
  readonly count: number;
  readonly onShowInChat: () => void;
}) {
  const gt = useGT();
  const { threadLights } = useThreadMarkSettings(props.environmentId);
  const lightId = props.stopped ? "blocked" : "asking";
  // The box needs its sign even when the sidebar has no such light.
  const mark = [...threadLights, ...DEFAULT_THREAD_LIGHTS].find((light) => light.id === lightId);
  return (
    <ComposerBanner.Row
      data-needs-you={props.stopped ? "stopped" : "working"}
      className="px-3 pt-1.5"
    >
      <ComposerBanner.Icon>
        {mark ? <ThreadLightMark mark={mark} count={props.count} /> : null}
      </ComposerBanner.Icon>
      <ComposerBanner.Content>
        <span className="font-medium text-foreground">{gt`Needs you`}</span>
        <ComposerBanner.Separator />
        <span className="min-w-0 truncate text-muted-foreground">
          {props.stopped ? gt`Stopped until you answer` : gt`Still working on the rest`}
        </span>
      </ComposerBanner.Content>
      <ComposerBanner.Actions>
        <InlineButton tone="muted" onClick={props.onShowInChat}>
          {gt`Show in chat`}
        </InlineButton>
      </ComposerBanner.Actions>
    </ComposerBanner.Row>
  );
}
