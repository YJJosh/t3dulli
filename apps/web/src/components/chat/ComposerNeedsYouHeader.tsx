import { useGT } from "gt-react";

import { ThreadLightMark } from "../ThreadLight";
import { InlineButton } from "../ui/button";
import { ComposerBanner } from "./ComposerBanner";

/** Heads the one place that holds every question and approval waiting on the user. */
export function ComposerNeedsYouHeader(props: {
  readonly stopped: boolean;
  readonly count: number;
  readonly onShowInChat: () => void;
}) {
  const gt = useGT();
  return (
    <ComposerBanner.Row
      data-needs-you={props.stopped ? "stopped" : "working"}
      className="px-3 pt-1.5"
    >
      <ComposerBanner.Icon>
        <ThreadLightMark light={props.stopped ? "blocked" : "asking"} count={props.count} />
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
