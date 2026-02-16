import { describe, expect, it } from "vitest";
import {
  emitAgentEvent,
  getAgentRunStateCountForTest,
  onAgentEvent,
  resetAgentRunContextForTest,
} from "./agent-events.js";

describe("agent-events lifecycle stability (e2e)", () => {
  it("does not leak per-run sequence state after many completed runs", () => {
    resetAgentRunContextForTest();

    for (let i = 0; i < 1000; i += 1) {
      const runId = `run-${i}`;
      emitAgentEvent({ runId, stream: "lifecycle", data: { phase: "start" } });
      emitAgentEvent({ runId, stream: "lifecycle", data: { phase: "end" } });
    }

    expect(getAgentRunStateCountForTest()).toBe(0);
  });

  it("resets seq to 1 when a runId is reused after terminal lifecycle", () => {
    resetAgentRunContextForTest();

    const seen: number[] = [];
    const stop = onAgentEvent((evt) => {
      if (evt.runId === "reused-run") {
        seen.push(evt.seq);
      }
    });

    emitAgentEvent({ runId: "reused-run", stream: "lifecycle", data: { phase: "start" } });
    emitAgentEvent({ runId: "reused-run", stream: "lifecycle", data: { phase: "end" } });
    emitAgentEvent({ runId: "reused-run", stream: "lifecycle", data: { phase: "start" } });

    stop();

    expect(seen).toEqual([1, 2, 1]);
    expect(getAgentRunStateCountForTest()).toBe(1);
  });
});
