import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  enqueueDelivery,
  loadPendingDeliveries,
  startDeliveryRecoveryLoop,
} from "./delivery-queue.js";

describe("delivery recovery loop (e2e)", () => {
  let tmpDir: string;
  let activeLoop: ReturnType<typeof startDeliveryRecoveryLoop> | null = null;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "openclaw-dq-loop-e2e-"));
  });

  afterEach(async () => {
    await activeLoop?.stop();
    activeLoop = null;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("recovers queued delivery during runtime without restart", async () => {
    let attempts = 0;
    const deliver = vi.fn(async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error("transient outage");
      }
    });
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

    await enqueueDelivery(
      { channel: "telegram", to: "123", payloads: [{ text: "hello" }] },
      tmpDir,
    );

    const loop = startDeliveryRecoveryLoop({
      deliver,
      log,
      loadConfig: () => ({}),
      stateDir: tmpDir,
      everyMs: 60_000,
      jitterMs: 0,
      delay: async () => {},
      runImmediately: true,
    });
    activeLoop = loop;

    await vi.waitFor(async () => {
      const pending = await loadPendingDeliveries(tmpDir);
      expect(pending).toHaveLength(1);
      expect(pending[0]?.retryCount).toBeGreaterThanOrEqual(1);
    });

    await loop.triggerNow();

    await vi.waitFor(async () => {
      const remaining = await loadPendingDeliveries(tmpDir);
      expect(remaining).toHaveLength(0);
    });

    expect(attempts).toBeGreaterThanOrEqual(2);
    await loop.stop();
    activeLoop = null;
  });

  it("survives restart: failed queue is recovered by next loop instance", async () => {
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

    await enqueueDelivery({ channel: "whatsapp", to: "+1", payloads: [{ text: "x" }] }, tmpDir);

    const firstLoop = startDeliveryRecoveryLoop({
      deliver: vi.fn(async () => {
        throw new Error("offline");
      }),
      log,
      loadConfig: () => ({}),
      stateDir: tmpDir,
      everyMs: 60_000,
      jitterMs: 0,
      delay: async () => {},
      runImmediately: true,
    });
    activeLoop = firstLoop;

    await vi.waitFor(async () => {
      const pending = await loadPendingDeliveries(tmpDir);
      expect(pending).toHaveLength(1);
      expect(pending[0]?.retryCount).toBeGreaterThanOrEqual(1);
    });

    await firstLoop.stop();
    activeLoop = null;

    const secondDeliver = vi.fn(async () => {});
    const secondLoop = startDeliveryRecoveryLoop({
      deliver: secondDeliver,
      log,
      loadConfig: () => ({}),
      stateDir: tmpDir,
      everyMs: 60_000,
      jitterMs: 0,
      delay: async () => {},
      runImmediately: true,
    });
    activeLoop = secondLoop;

    await vi.waitFor(async () => {
      const remaining = await loadPendingDeliveries(tmpDir);
      expect(remaining).toHaveLength(0);
    });

    expect(secondDeliver).toHaveBeenCalledTimes(1);
    await secondLoop.stop();
    activeLoop = null;
  });
});
