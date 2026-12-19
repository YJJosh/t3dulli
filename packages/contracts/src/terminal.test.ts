import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  chunkTerminalWrite,
  retainTerminalSnapshotHistory,
  retainedTerminalHistory,
  skipTerminalSnapshotContinuation,
  TERMINAL_WRITE_MAX_LENGTH,
  TerminalSummary,
  TerminalAttachInput,
  TerminalOpenInput,
  terminalSequenceStateAfter,
} from "./terminal.ts";
import { TERMINAL_MCP_MAX_WAIT_MS, TerminalMcpReadInput } from "./terminalMcp.ts";

const decodeTerminalOpenInput = Schema.decodeSync(TerminalOpenInput);
const decodeTerminalAttachInput = Schema.decodeSync(TerminalAttachInput);

describe("terminal snapshot replay after a clipped CSI", () => {
  it("keeps line breaks the terminal executed inside the CSI", () => {
    const state = terminalSequenceStateAfter(0, "\u001b[3");
    expect(skipTerminalSnapshotContinuation(state, "\r\n1mREADY")).toEqual({
      state: 0,
      data: "\r\nREADY",
    });
    expect(skipTerminalSnapshotContinuation(state, "\r\n1\u001b[mREADY")).toEqual({
      state: 0,
      data: "\r\n\u001b[mREADY",
    });
    expect(retainTerminalSnapshotHistory("\u001b[3\r\n1mREADY", 9)).toEqual({
      history: "\r\nREADY",
    });
    expect(retainTerminalSnapshotHistory("\u001b[3\r\n1234567", 9)).toEqual({
      history: "\r\n",
      historySequenceState: state,
    });
    expect(retainTerminalSnapshotHistory("\u001b[3\r\n\u001b[31", 6)).toEqual({
      history: "\r\n\u001b[31",
    });
    expect(retainTerminalSnapshotHistory("\u001b[3\r\n\u001b[3\r\n1", 8)).toEqual({
      history: "\r\n\u001b[3\r\n1",
    });
  });
});

describe("retainedTerminalHistory", () => {
  it("keeps a new escape sequence after a clipped sequence and still consumes ST", () => {
    expect(retainedTerminalHistory("\u001b]0;title\u001b[?2004hREADY", 15)).toBe(
      "\u001b[?2004hREADY",
    );
    expect(retainedTerminalHistory("\u001b[3\r\n1\u001b[mREADY", 11)).toBe("\r\n\u001b[mREADY");
    expect(retainedTerminalHistory("\u001b[3\r\n1\u001b", 4)).toBe("\r\n\u001b");
    expect(retainedTerminalHistory("\u001b]0;title\u001b\\READY", 10)).toBe("READY");
  });
});

function decodeSync<S extends Schema.Top>(schema: S, input: unknown): Schema.Schema.Type<S> {
  return Schema.decodeUnknownSync(schema as never)(input) as Schema.Schema.Type<S>;
}

describe("TerminalSummary", () => {
  const summary = {
    threadId: "thread-1",
    terminalId: "agent-1a2b3c4d",
    cwd: "/tmp/project",
    worktreePath: null,
    status: "running",
    pid: 42,
    exitCode: null,
    exitSignal: null,
    hasRunningSubprocess: false,
    label: "Build",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };

  it("decodes summaries from servers without a controller", () => {
    expect(decodeSync(TerminalSummary, summary).controller).toBeUndefined();
    expect(decodeSync(TerminalSummary, { ...summary, controller: "agent" }).controller).toBe(
      "agent",
    );
    expect(() => decodeSync(TerminalSummary, { ...summary, controller: "both" })).toThrow();
  });
});

describe("TerminalMcpReadInput", () => {
  it("caps waits", () => {
    const input = { terminalId: "agent-1a2b3c4d", waitFor: "exit" };
    expect(
      decodeSync(TerminalMcpReadInput, { ...input, timeoutMs: TERMINAL_MCP_MAX_WAIT_MS }),
    ).toMatchObject({ timeoutMs: TERMINAL_MCP_MAX_WAIT_MS });
    expect(() =>
      decodeSync(TerminalMcpReadInput, { ...input, timeoutMs: TERMINAL_MCP_MAX_WAIT_MS + 1 }),
    ).toThrow();
  });
});

describe("chunkTerminalWrite", () => {
  it("splits oversized writes so every chunk fits the contract", () => {
    const chunks = chunkTerminalWrite("y".repeat(TERMINAL_WRITE_MAX_LENGTH * 2 + 5));
    expect(chunks.map((chunk) => chunk.length)).toEqual([
      TERMINAL_WRITE_MAX_LENGTH,
      TERMINAL_WRITE_MAX_LENGTH,
      5,
    ]);
    expect(chunks.join("")).toHaveLength(TERMINAL_WRITE_MAX_LENGTH * 2 + 5);
  });
});

describe("terminal path edge whitespace", () => {
  it("keeps edge spaces in open and attach cwd and worktreePath", () => {
    const input = {
      threadId: "thread-1",
      terminalId: "term-1",
      cwd: "/tmp/wt ",
      worktreePath: "/tmp/wt ",
    };
    for (const decoded of [decodeTerminalOpenInput(input), decodeTerminalAttachInput(input)]) {
      expect(decoded.cwd).toBe("/tmp/wt ");
      expect(decoded.worktreePath).toBe("/tmp/wt ");
    }
  });
});
