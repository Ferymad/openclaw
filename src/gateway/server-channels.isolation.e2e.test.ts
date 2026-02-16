import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => {
  const plugins = new Map<string, unknown>();
  return {
    plugins,
    reset: () => plugins.clear(),
  };
});

vi.mock("../channels/plugins/index.js", () => ({
  getChannelPlugin: (id: string) => hoisted.plugins.get(id),
  listChannelPlugins: () => Array.from(hoisted.plugins.values()),
}));

vi.mock("../channels/plugins/helpers.js", () => ({
  resolveChannelDefaultAccountId: ({ accountIds }: { accountIds?: string[] }) =>
    accountIds?.[0] ?? "default",
}));

vi.mock("../infra/outbound/target-resolver.js", () => ({
  resetDirectoryCache: vi.fn(),
}));

function createPlugin(params: {
  id: string;
  isConfigured?: (account: unknown, cfg: unknown) => Promise<boolean> | boolean;
  startAccount?: (ctx: unknown) => Promise<void> | void;
  stopAccount?: (ctx: unknown) => Promise<void> | void;
}) {
  return {
    id: params.id,
    config: {
      listAccountIds: () => ["default"],
      resolveAccount: () => ({}),
      isConfigured: params.isConfigured,
    },
    gateway: {
      startAccount: params.startAccount,
      stopAccount: params.stopAccount,
    },
    status: {
      defaultRuntime: {
        accountId: "default",
        running: false,
        lastError: null,
      },
    },
  };
}

describe("channel lifecycle isolation (e2e)", () => {
  const prevStartTimeout = process.env.OPENCLAW_CHANNEL_START_TIMEOUT_MS;
  const prevStopTimeout = process.env.OPENCLAW_CHANNEL_STOP_TIMEOUT_MS;

  beforeEach(() => {
    hoisted.reset();
    process.env.OPENCLAW_CHANNEL_START_TIMEOUT_MS = "20";
    process.env.OPENCLAW_CHANNEL_STOP_TIMEOUT_MS = "20";
  });

  afterEach(() => {
    hoisted.reset();
    vi.clearAllMocks();
    if (prevStartTimeout === undefined) {
      delete process.env.OPENCLAW_CHANNEL_START_TIMEOUT_MS;
    } else {
      process.env.OPENCLAW_CHANNEL_START_TIMEOUT_MS = prevStartTimeout;
    }
    if (prevStopTimeout === undefined) {
      delete process.env.OPENCLAW_CHANNEL_STOP_TIMEOUT_MS;
    } else {
      process.env.OPENCLAW_CHANNEL_STOP_TIMEOUT_MS = prevStopTimeout;
    }
  });

  it("keeps other channels healthy when one channel hangs during startup", async () => {
    const hungPlugin = createPlugin({
      id: "hung",
      isConfigured: () => new Promise<boolean>(() => {}),
      startAccount: vi.fn(async () => {}),
    });
    const healthyStart = vi.fn(async () => {});
    const healthyPlugin = createPlugin({
      id: "healthy",
      isConfigured: () => true,
      startAccount: healthyStart,
    });

    hoisted.plugins.set("hung", hungPlugin);
    hoisted.plugins.set("healthy", healthyPlugin);

    vi.resetModules();
    const { createChannelManager } = await import("./server-channels.js");

    const manager = createChannelManager({
      loadConfig: () => ({}),
      channelLogs: {
        hung: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
        healthy: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
      } as unknown as Record<string, { error: (...args: unknown[]) => void }>,
      channelRuntimeEnvs: {
        hung: {},
        healthy: {},
      } as unknown as Record<string, object>,
    });

    await manager.startChannels();

    expect(healthyStart).toHaveBeenCalledTimes(1);
    const snapshot = manager.getRuntimeSnapshot();
    expect(snapshot.channelAccounts.hung?.default?.lastError).toContain("timed out");
    expect(snapshot.channelAccounts.healthy?.default?.lastError ?? null).toBeNull();
  });

  it("stop timeout does not deadlock shutdown path", async () => {
    const startAccount = vi.fn(() => new Promise<void>(() => {}));
    const stopAccount = vi.fn(() => new Promise<void>(() => {}));
    const plugin = createPlugin({
      id: "hangstop",
      isConfigured: () => true,
      startAccount,
      stopAccount,
    });
    hoisted.plugins.set("hangstop", plugin);

    vi.resetModules();
    const { createChannelManager } = await import("./server-channels.js");

    const manager = createChannelManager({
      loadConfig: () => ({}),
      channelLogs: {
        hangstop: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
      } as unknown as Record<string, { error: (...args: unknown[]) => void }>,
      channelRuntimeEnvs: {
        hangstop: {},
      } as unknown as Record<string, object>,
    });

    await manager.startChannel("hangstop" as never);

    const startedAt = Date.now();
    await manager.stopChannel("hangstop" as never);
    const elapsed = Date.now() - startedAt;

    expect(elapsed).toBeLessThan(500);
    const snapshot = manager.getRuntimeSnapshot();
    expect(snapshot.channelAccounts.hangstop?.default?.running).toBe(false);
    expect(snapshot.channelAccounts.hangstop?.default?.lastError).toContain("timed out");
  });
});
