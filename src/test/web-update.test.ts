import { beforeEach, describe, expect, it, vi } from "vitest";

const plugin = vi.hoisted(() => ({
  getState: vi.fn(),
  check: vi.fn(),
  autoCheck: vi.fn(),
  markHealthy: vi.fn(),
  restart: vi.fn(),
  reset: vi.fn(),
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => true,
    isPluginAvailable: () => true,
    getPlatform: () => "android",
  },
  registerPlugin: () => plugin,
}));

import {
  applyPendingWebUpdate,
  autoCheckForWebUpdate,
  checkForWebUpdate,
  isOtaSupported,
  markWebBundleHealthy,
  resetToBundledWeb,
  saveOtaAuto,
  type WebBundleState,
} from "../lib/web-update";

function sampleState(overrides: Partial<WebBundleState> = {}): WebBundleState {
  return {
    activeId: "",
    previousId: "",
    pendingId: "",
    runningId: "",
    bundledId: "builtin",
    bundledVersion: "0.3.14",
    bundledBuildNumber: 0,
    activeBuildNumber: 0,
    bridgeVersion: 1,
    nativeVersionCode: 100117,
    failedIds: [],
    ...overrides,
  };
}

beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
    clear: () => store.clear(),
  });
  vi.stubGlobal("navigator", { onLine: true });
  for (const fn of Object.values(plugin)) fn.mockReset();
});

describe("web update wrapper", () => {
  it("is supported only on native Android with the plugin", () => {
    expect(isOtaSupported()).toBe(true);
  });

  it("returns check results and notifies subscribers", async () => {
    const state = sampleState();
    plugin.check.mockResolvedValue({ status: "up-to-date", state });
    await expect(checkForWebUpdate()).resolves.toEqual({
      status: "up-to-date",
      state,
    });
  });

  it("shares one in-flight operation between auto and manual checks", async () => {
    let resolveAuto!: (value: unknown) => void;
    plugin.autoCheck.mockReturnValue(
      new Promise((resolve) => {
        resolveAuto = resolve;
      }),
    );
    const auto = autoCheckForWebUpdate();
    const manual = checkForWebUpdate();
    expect(plugin.autoCheck).toHaveBeenCalledTimes(1);
    expect(plugin.check).not.toHaveBeenCalled();
    const value = { status: "up-to-date", state: sampleState() };
    resolveAuto(value);
    await expect(manual).resolves.toEqual(value);
    await expect(auto).resolves.toEqual(value);
  });

  it("reruns a manual check when a joined auto-check was skipped", async () => {
    plugin.autoCheck.mockResolvedValue({ status: "skipped" });
    const state = sampleState();
    plugin.check.mockResolvedValue({ status: "up-to-date", state });
    const auto = autoCheckForWebUpdate();
    const manual = checkForWebUpdate();
    await expect(manual).resolves.toEqual({ status: "up-to-date", state });
    await expect(auto).resolves.toBeNull();
    expect(plugin.check).toHaveBeenCalledTimes(1);
  });

  it("rejects malformed check results", async () => {
    for (const bad of [[], {}, { status: "bogus" }, { status: "ready" }]) {
      plugin.check.mockResolvedValue(bad);
      await expect(checkForWebUpdate()).resolves.toEqual({
        status: "error",
        message: "Invalid update result",
      });
    }
  });

  it("treats a malformed health result as unconfirmed", async () => {
    plugin.markHealthy.mockResolvedValue(undefined);
    await expect(markWebBundleHealthy()).resolves.toBe(false);
    expect(plugin.markHealthy).toHaveBeenCalledTimes(2);
  });

  it("maps synchronous plugin throws to an error result", async () => {
    plugin.check.mockImplementation(() => {
      throw new Error("sync boom");
    });
    await expect(checkForWebUpdate()).resolves.toEqual({
      status: "error",
      message: "sync boom",
    });
  });

  it("maps native check failures to an error result", async () => {
    plugin.check.mockRejectedValue(new Error("bridge failed"));
    await expect(checkForWebUpdate()).resolves.toEqual({
      status: "error",
      message: "bridge failed",
    });
  });

  it("retries a pending health mark once", async () => {
    plugin.markHealthy
      .mockResolvedValueOnce({ pending: true })
      .mockResolvedValueOnce({ pending: false });
    await expect(markWebBundleHealthy()).resolves.toBe(true);
    expect(plugin.markHealthy).toHaveBeenCalledTimes(2);
  });

  it("retries a failed health mark once", async () => {
    plugin.markHealthy
      .mockRejectedValueOnce(new Error("bridge"))
      .mockResolvedValueOnce({ pending: false });
    await expect(markWebBundleHealthy()).resolves.toBe(true);
    expect(plugin.markHealthy).toHaveBeenCalledTimes(2);
  });

  it("reports false when health remains unconfirmed", async () => {
    plugin.markHealthy.mockResolvedValue({ pending: true });
    await expect(markWebBundleHealthy()).resolves.toBe(false);
  });

  it("skips auto checks when disabled or offline", async () => {
    saveOtaAuto(false);
    await expect(autoCheckForWebUpdate()).resolves.toBeNull();
    expect(plugin.autoCheck).not.toHaveBeenCalled();

    saveOtaAuto(true);
    vi.stubGlobal("navigator", { onLine: false });
    await expect(autoCheckForWebUpdate()).resolves.toBeNull();
    expect(plugin.autoCheck).not.toHaveBeenCalled();
  });

  it("maps skipped auto checks to null and passes wifiOnly", async () => {
    plugin.autoCheck.mockResolvedValue({ status: "skipped" });
    await expect(autoCheckForWebUpdate()).resolves.toBeNull();
    expect(plugin.autoCheck).toHaveBeenCalledWith({ wifiOnly: true });
  });

  it("validates restart result shape", async () => {
    plugin.restart.mockResolvedValueOnce(undefined);
    await expect(applyPendingWebUpdate()).rejects.toThrow(
      "Invalid update restart result",
    );
    plugin.restart.mockResolvedValueOnce({ reloaded: "yes" });
    await expect(applyPendingWebUpdate()).rejects.toThrow(
      "Invalid update restart result",
    );
    plugin.restart.mockResolvedValueOnce({ reloaded: true });
    await expect(applyPendingWebUpdate()).resolves.toBe(true);
  });

  it("delegates reset to native", async () => {
    plugin.reset.mockResolvedValue(undefined);
    await resetToBundledWeb();
    expect(plugin.reset).toHaveBeenCalledTimes(1);
  });
});
