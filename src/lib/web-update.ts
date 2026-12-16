import { Capacitor, registerPlugin } from "@capacitor/core";

export type WebBundleState = {
  activeId: string;
  previousId: string;
  pendingId: string;
  runningId: string;
  bundledId: string;
  bundledVersion: string;
  bundledBuildNumber: number;
  activeBuildNumber: number;
  bridgeVersion: number;
  nativeVersionCode: number;
  failedIds: string[];
  disabled?: boolean;
};

export type OtaCheckResult =
  | { status: "unsupported" | "skipped" }
  | {
      status: "up-to-date" | "ready" | "needs-app-update" | "rolled-back";
      state: WebBundleState;
    }
  | { status: "error"; message: string; code?: string; state?: WebBundleState };

type NativeWebBundlePlugin = {
  getState(): Promise<WebBundleState>;
  check(): Promise<OtaCheckResult>;
  autoCheck(options: { wifiOnly: boolean }): Promise<OtaCheckResult>;
  markHealthy(): Promise<{ pending: boolean }>;
  restart(): Promise<{ reloaded: boolean }>;
  reset(): Promise<void>;
};

const WebBundle = registerPlugin<NativeWebBundlePlugin>("WebBundle");
const AUTO_KEY = "souzi-ota-auto";
const WIFI_ONLY_KEY = "souzi-ota-wifi-only";

const listeners = new Set<() => void>();
let inFlight: { manual: boolean; promise: Promise<OtaCheckResult> } | null =
  null;

export function subscribeOtaState(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function notifyOtaState(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch (error) {
      console.warn("OTA state listener failed:", error);
    }
  }
}

export function loadOtaAuto(): boolean {
  try {
    return localStorage.getItem(AUTO_KEY) !== "0";
  } catch {
    return true;
  }
}

export function saveOtaAuto(enabled: boolean): void {
  try {
    localStorage.setItem(AUTO_KEY, enabled ? "1" : "0");
  } catch {
    // Storage unavailable; the next start falls back to the default.
  }
}

export function loadOtaWifiOnly(): boolean {
  try {
    return localStorage.getItem(WIFI_ONLY_KEY) !== "0";
  } catch {
    return true;
  }
}

export function saveOtaWifiOnly(enabled: boolean): void {
  try {
    localStorage.setItem(WIFI_ONLY_KEY, enabled ? "1" : "0");
  } catch {
    // Storage unavailable; the next start falls back to the default.
  }
}

export function isOtaSupported(): boolean {
  return (
    Capacitor.isNativePlatform() &&
    Capacitor.isPluginAvailable("WebBundle") &&
    Capacitor.getPlatform() === "android"
  );
}

export function isWebBundleState(value: unknown): value is WebBundleState {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.activeId === "string" &&
    typeof v.previousId === "string" &&
    typeof v.pendingId === "string" &&
    typeof v.runningId === "string" &&
    typeof v.bundledId === "string" &&
    typeof v.bundledVersion === "string" &&
    typeof v.bundledBuildNumber === "number" &&
    typeof v.activeBuildNumber === "number" &&
    typeof v.bridgeVersion === "number" &&
    typeof v.nativeVersionCode === "number" &&
    Array.isArray(v.failedIds) &&
    v.failedIds.every((id) => typeof id === "string") &&
    (v.disabled === undefined || typeof v.disabled === "boolean")
  );
}

export async function getWebBundleState(): Promise<WebBundleState | null> {
  if (!isOtaSupported()) return null;
  try {
    const result = await WebBundle.getState();
    return isWebBundleState(result) ? result : null;
  } catch {
    return null;
  }
}

/**
 * Confirms the first healthy boot of a pending bundle. Resolves only after
 * native accepted the mark (retrying once) so auto-check cannot race ahead of
 * health confirmation.
 */
export async function markWebBundleHealthy(): Promise<boolean> {
  if (!isOtaSupported()) return true;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const result = await WebBundle.markHealthy();
      if (result && typeof result.pending === "boolean" && !result.pending) {
        notifyOtaState();
        return true;
      }
    } catch {
      // Retry once below.
    }
  }
  console.warn("Web bundle health could not be confirmed");
  return false;
}

function errorResult(error: unknown): OtaCheckResult {
  return {
    status: "error",
    message: error instanceof Error ? error.message : String(error),
  };
}

function normalizeResult(value: unknown): OtaCheckResult {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return errorResult(new Error("Invalid update result"));
  }
  const result = value as Record<string, unknown>;
  const status = result.status;
  if (status === "unsupported" || status === "skipped") return { status };
  if (
    status === "up-to-date" ||
    status === "ready" ||
    status === "needs-app-update" ||
    status === "rolled-back"
  ) {
    if (!isWebBundleState(result.state)) {
      return errorResult(new Error("Invalid update result"));
    }
    return { status, state: result.state };
  }
  if (status === "error") {
    return {
      status: "error",
      message:
        typeof result.message === "string"
          ? result.message
          : "Unknown update error",
      ...(typeof result.code === "string" ? { code: result.code } : {}),
      ...(isWebBundleState(result.state) ? { state: result.state } : {}),
    };
  }
  return errorResult(new Error("Invalid update result"));
}

function shareCheck(
  start: () => Promise<OtaCheckResult>,
  manual: boolean,
): Promise<OtaCheckResult> {
  const current = inFlight;
  if (current) {
    if (manual && !current.manual) {
      return current.promise.then((result) => {
        if (result.status !== "skipped") return result;
        // An auto-check skipped by native throttling must not swallow an
        // explicit user check; run the unthrottled path now.
        return shareCheck(() => WebBundle.check(), true);
      });
    }
    return current.promise;
  }
  let raw: Promise<OtaCheckResult>;
  try {
    raw = Promise.resolve(start());
  } catch (error) {
    raw = Promise.resolve(errorResult(error));
  }
  const task = raw
    .catch(errorResult)
    .then((value) => {
      const result = normalizeResult(value);
      notifyOtaState();
      return result;
    });
  const entry = { manual, promise: task };
  entry.promise = task.finally(() => {
    if (inFlight === entry) inFlight = null;
  });
  inFlight = entry;
  return entry.promise;
}

export function checkForWebUpdate(): Promise<OtaCheckResult> {
  if (!isOtaSupported()) return Promise.resolve({ status: "unsupported" });
  return shareCheck(() => WebBundle.check(), true);
}

export async function applyPendingWebUpdate(): Promise<boolean> {
  if (!isOtaSupported()) return false;
  const result = await WebBundle.restart();
  if (
    !result ||
    typeof result !== "object" ||
    Array.isArray(result) ||
    typeof result.reloaded !== "boolean"
  ) {
    throw new Error("Invalid update restart result");
  }
  notifyOtaState();
  return result.reloaded;
}

export async function resetToBundledWeb(): Promise<void> {
  if (!isOtaSupported()) return;
  await WebBundle.reset();
  notifyOtaState();
}

/** Background check; native owns throttling, backoff and download. */
export async function autoCheckForWebUpdate(): Promise<OtaCheckResult | null> {
  if (!isOtaSupported()) return null;
  if (!loadOtaAuto()) return null;
  if (navigator.onLine === false) return null;
  try {
    const result = await shareCheck(
      () => WebBundle.autoCheck({ wifiOnly: loadOtaWifiOnly() }),
      false,
    );
    if (result.status === "skipped" || result.status === "unsupported") {
      return null;
    }
    return result;
  } catch (error) {
    return errorResult(error);
  }
}
