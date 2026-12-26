import type { TerminalSummary } from "@t3tools/contracts/terminal";
import { msg, plural, part, mSource } from "gt-react";

import type { MessageResolver } from "~/i18n/messages";

export interface ThreadTerminalGroups {
  readonly running: ReadonlyArray<TerminalSummary>;
  readonly settled: ReadonlyArray<TerminalSummary>;
  readonly failedCount: number;
}

export function terminalFailed(summary: TerminalSummary): boolean {
  return summary.status === "error" || (summary.exitCode !== null && summary.exitCode !== 0);
}

/** An idle shell the user owns is just a prompt; only work worth watching makes a group. */
export function groupThreadTerminals(
  summaries: ReadonlyArray<TerminalSummary>,
): ThreadTerminalGroups {
  const running: TerminalSummary[] = [];
  const settled: TerminalSummary[] = [];
  for (const summary of summaries) {
    if (summary.status === "exited" || summary.status === "error") settled.push(summary);
    else if (summary.controller === "agent" || summary.hasRunningSubprocess) running.push(summary);
  }
  return { running, settled, failedCount: settled.filter(terminalFailed).length };
}

export function terminalGroupLabel(
  group: "running" | "settled",
  count: number,
  resolve: MessageResolver = mSource,
): string {
  return group === "running"
    ? resolve(
        msg`${plural({ count }, { one: part`${{ count }} running terminal`, other: part`${{ count }} running terminals` })}`,
      )
    : resolve(
        msg`${plural({ count }, { one: part`${{ count }} settled terminal`, other: part`${{ count }} settled terminals` })}`,
      );
}

export function terminalStatusLabel(
  summary: TerminalSummary,
  resolve: MessageResolver = mSource,
): string {
  if (summary.status === "error") return resolve(msg({ context: "terminal status" })`Error`);
  if (summary.status === "exited") {
    return summary.exitCode === null || summary.exitCode === 0
      ? resolve(msg({ context: "terminal status" })`Exited`)
      : resolve(msg({ context: "terminal status, exit code" })`Exit ${{ code: summary.exitCode }}`);
  }
  return summary.hasRunningSubprocess
    ? resolve(msg({ context: "terminal status" })`Running`)
    : resolve(msg({ context: "terminal status" })`Idle`);
}
