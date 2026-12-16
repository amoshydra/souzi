import { Capacitor, registerPlugin } from "@capacitor/core";
import {
  OTA_BRIDGE_VERSION,
  OTA_BUNDLE_HOST,
  OTA_CHECK_INTERVAL_MS,
  OTA_KEY_ID,
  OTA_MANIFEST_URL,
  OTA_PUBLIC_KEY_SPKI_B64,
  OTA_SCHEMA,
} from "./ota-config";

export type OtaManifest = {
  schema: number;
  bundleId: string;
  version: string;
  gitSha: string;
  builtAt: string;
  buildNumber: number;
  minBridge: number;
  minNativeVersionCode: number;
  dbVersion: number;
  url: string;
  bytes: number;
  sha256: string;
  keyId: string;
  signature: string;
};

export type WebBundleState = {
  activeId: string;
  activePath: string;
  previousId: string;
  pendingId: string;
  bundledId: string;
  bundledVersion: string;
  bundledSha: string;
  bundledDbVersion: number;
  bundledBuiltAt: string;
  bundledBuildNumber: number;
  activeBuiltAt: string;
  activeBuildNumber: number;
  bridgeVersion: number;
  nativeVersionCode: number;
  failedIds: string[];
  endpoint?: string;
  disabled?: boolean;
};

export type OtaNetworkStatus = {
  online: boolean;
  wifi: boolean;
  metered: boolean;
};

export type OtaCheckResult =
  | { status: "unsupported" }
  | {
      status: "up-to-date" | "ready";
      manifest: OtaManifest;
      state: WebBundleState;
    }
  | { status: "available"; manifest: OtaManifest; state: WebBundleState }
  | { status: "needs-app-update"; manifest: OtaManifest; state: WebBundleState }
  | {
      status: "rolled-back";
      manifest: OtaManifest;
      state: WebBundleState;
    }
  | { status: "error"; message: string };

type NativeWebBundlePlugin = {
  getState(): Promise<WebBundleState>;
  stage(options: {
    manifest: OtaManifest;
  }): Promise<{ bundleId: string; path: string; bytes: number; sha256: string }>;
  getNetworkStatus(): Promise<OtaNetworkStatus>;
  activate(options: {
    bundleId: string;
    reload: boolean;
  }): Promise<{ bundleId: string; reload: boolean }>;
  markHealthy(): Promise<void>;
  reset(): Promise<void>;
  clearFailed(options: { bundleId: string }): Promise<void>;
};

const WebBundle = registerPlugin<NativeWebBundlePlugin>("WebBundle");
const CHECKED_AT_KEY = "souzi-ota-checked-at";
const RETRY_AFTER_KEY = "souzi-ota-retry-after";
const ERROR_RETRY_MS = 15 * 60 * 1000;
const MAX_MANIFEST_BYTES = 64 * 1024;
const AUTO_KEY = "souzi-ota-auto";
const WIFI_ONLY_KEY = "souzi-ota-wifi-only";
const FETCH_TIMEOUT_MS = 15000;
const MAX_BUNDLE_BYTES = 20 * 1024 * 1024;
const BUNDLE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

const listeners = new Set<() => void>();
let inFlight: Promise<OtaCheckResult> | null = null;
let resetEpoch = 0;

export function subscribeOtaState(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function notifyOtaState(): void {
  for (const listener of listeners) listener();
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

/** The exact bytes ECDSA signs over. Kept in the same order as the signer. */
export function manifestSigningPayload(
  manifest: Omit<OtaManifest, "signature">,
): string {
  return [
    manifest.schema,
    manifest.bundleId,
    manifest.version,
    manifest.gitSha,
    manifest.builtAt,
    manifest.buildNumber,
    manifest.minBridge,
    manifest.minNativeVersionCode,
    manifest.dbVersion,
    manifest.url,
    manifest.bytes,
    manifest.sha256,
    manifest.keyId,
  ].join("\n");
}

function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function isString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isInt(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= 2147483647
  );
}

export function isValidOtaManifest(value: unknown): value is OtaManifest {
  if (!value || typeof value !== "object") return false;
  const m = value as Record<string, unknown>;
  if (m.schema !== OTA_SCHEMA) return false;
  if (!isString(m.bundleId) || !BUNDLE_ID_PATTERN.test(m.bundleId)) {
    return false;
  }
  if (
    !isString(m.version) ||
    !isString(m.gitSha) ||
    !isString(m.builtAt) ||
    !isString(m.keyId) ||
    !isString(m.signature)
  ) {
    return false;
  }
  if (
    !isInt(m.buildNumber) ||
    m.buildNumber < 1 ||
    !isInt(m.minBridge) ||
    !isInt(m.minNativeVersionCode) ||
    !isInt(m.dbVersion) ||
    !isInt(m.bytes) ||
    m.bytes <= 0 ||
    m.bytes > MAX_BUNDLE_BYTES
  ) {
    return false;
  }
  if (!isString(m.sha256) || !/^[0-9a-f]{64}$/i.test(m.sha256)) return false;
  if (!isString(m.url)) return false;
  try {
    const url = new URL(m.url);
    if (url.protocol !== "https:" || url.hostname !== OTA_BUNDLE_HOST) {
      return false;
    }
    if (url.port !== "") return false;
    if (!url.pathname.startsWith("/souzi/android/bundles/")) return false;
    if (!url.pathname.endsWith(".zip")) return false;
  } catch {
    return false;
  }
  return true;
}

export async function verifyOtaManifest(
  manifest: OtaManifest,
  publicKeySpkiB64: string = OTA_PUBLIC_KEY_SPKI_B64,
): Promise<boolean> {
  if (!isValidOtaManifest(manifest)) return false;
  if (manifest.keyId !== OTA_KEY_ID) return false;
  const { signature, ...unsigned } = manifest;
  try {
    const key = await crypto.subtle.importKey(
      "spki",
      base64ToBytes(publicKeySpkiB64),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    return await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      key,
      base64ToBytes(signature),
      new TextEncoder().encode(manifestSigningPayload(unsigned)),
    );
  } catch {
    return false;
  }
}

export async function fetchOtaManifest(
  endpoint: string = OTA_MANIFEST_URL,
  publicKeySpkiB64: string = OTA_PUBLIC_KEY_SPKI_B64,
): Promise<OtaManifest> {
  const separator = endpoint.includes("?") ? "&" : "?";
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(`${endpoint}${separator}t=${Date.now()}`, {
      cache: "no-store",
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`manifest HTTP ${response.status}`);
    const lengthHeader = Number(response.headers.get("content-length") ?? 0);
    if (lengthHeader > MAX_MANIFEST_BYTES) throw new Error("manifest is too large");
    let text: string;
    if (response.body && typeof response.body.getReader === "function") {
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_MANIFEST_BYTES) {
          controller.abort();
          throw new Error("manifest is too large");
        }
        chunks.push(value);
      }
      const merged = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }
      text = new TextDecoder().decode(merged);
    } else {
      text = await response.text();
      if (new TextEncoder().encode(text).byteLength > MAX_MANIFEST_BYTES) {
        throw new Error("manifest is too large");
      }
    }
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      throw new Error("manifest is malformed");
    }
    if (!isValidOtaManifest(value)) throw new Error("manifest is malformed");
    if (!(await verifyOtaManifest(value, publicKeySpkiB64))) {
      throw new Error("manifest signature is invalid");
    }
    return value;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function getWebBundleState(): Promise<WebBundleState | null> {
  if (!isOtaSupported()) return null;
  try {
    return await WebBundle.getState();
  } catch {
    return null;
  }
}

export function markWebBundleHealthy(): void {
  if (!isOtaSupported()) return;
  void WebBundle.markHealthy().catch(() => {});
}

function isPendingReady(state: WebBundleState): boolean {
  return Boolean(
    state.pendingId && state.activeId && state.pendingId === state.activeId,
  );
}

export type OtaDecision =
  | "rolled-back"
  | "ready"
  | "needs-app-update"
  | "up-to-date"
  | "available";

/** Pure compatibility/version decision shared by the updater and its tests. */
export function evaluateOtaManifest(
  manifest: OtaManifest,
  state: WebBundleState,
): OtaDecision {
  const currentId = state.activeId || state.bundledId;
  if (manifest.bundleId === currentId) {
    return isPendingReady(state) ? "ready" : "up-to-date";
  }
  const currentBuildNumber = state.activeId
    ? state.activeBuildNumber
    : state.bundledBuildNumber;
  if (manifest.buildNumber < currentBuildNumber) return "up-to-date";
  if (state.failedIds.includes(manifest.bundleId)) return "rolled-back";
  if (isPendingReady(state)) return "ready";
  if (
    manifest.dbVersion !== state.bundledDbVersion ||
    manifest.minBridge > state.bridgeVersion ||
    manifest.minBridge > OTA_BRIDGE_VERSION ||
    manifest.minNativeVersionCode > state.nativeVersionCode
  ) {
    return "needs-app-update";
  }
  return "available";
}

export function checkForWebUpdate(options?: {
  download?: boolean;
  endpoint?: string;
  publicKeySpkiB64?: string;
  manifest?: OtaManifest;
}): Promise<OtaCheckResult> {
  if (!isOtaSupported()) return Promise.resolve({ status: "unsupported" });
  if (inFlight) return inFlight;
  inFlight = runCheck(options).finally(() => {
    inFlight = null;
  });
  return inFlight;
}

async function runCheck(options?: {
  download?: boolean;
  endpoint?: string;
  publicKeySpkiB64?: string;
  manifest?: OtaManifest;
}): Promise<OtaCheckResult> {
  const epoch = resetEpoch;
  try {
    const state = await WebBundle.getState();
    if (state.disabled) return { status: "unsupported" };
    const manifest =
      options?.manifest ??
      (await fetchOtaManifest(options?.endpoint, options?.publicKeySpkiB64));
    if (
      options?.manifest &&
      (!isValidOtaManifest(manifest) ||
        !(await verifyOtaManifest(
          manifest,
          options.publicKeySpkiB64 ?? OTA_PUBLIC_KEY_SPKI_B64,
        )))
    ) {
      throw new Error("manifest signature is invalid");
    }
    if (resetEpoch !== epoch) throw new Error("update cancelled");

    const decision = evaluateOtaManifest(manifest, state);
    if (decision === "rolled-back") {
      return { status: "rolled-back", manifest, state };
    }
    if (decision === "ready") {
      // A staged bundle is waiting for a restart; do not chain another
      // activation over it, because it is still the rollback target.
      notifyOtaState();
      return { status: "ready", manifest, state };
    }
    if (decision === "needs-app-update") {
      return { status: "needs-app-update", manifest, state };
    }
    if (decision === "up-to-date") {
      notifyOtaState();
      return { status: "up-to-date", manifest, state };
    }

    if (options?.download === false) {
      return { status: "available", manifest, state };
    }

    await WebBundle.stage({ manifest });
    if (resetEpoch !== epoch) throw new Error("update cancelled");
    await WebBundle.activate({ bundleId: manifest.bundleId, reload: false });
    const nextState = await WebBundle.getState();
    notifyOtaState();
    return { status: "ready", manifest, state: nextState };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn("Web update check failed:", message);
    return { status: "error", message };
  }
}

export async function applyPendingWebUpdate(): Promise<boolean> {
  if (!isOtaSupported()) return false;
  const state = await WebBundle.getState();
  if (!state.pendingId || state.pendingId !== state.activeId) return false;
  await WebBundle.activate({ bundleId: state.pendingId, reload: true });
  return true;
}

export async function resetToBundledWeb(): Promise<void> {
  if (!isOtaSupported()) return;
  resetEpoch += 1;
  try {
    localStorage.removeItem(CHECKED_AT_KEY);
    localStorage.removeItem(RETRY_AFTER_KEY);
  } catch {
    // Ignore unavailable storage.
  }
  await WebBundle.reset();
  notifyOtaState();
}

/** Background check at most once per interval. Never throws. */
export async function autoCheckForWebUpdate(): Promise<OtaCheckResult | null> {
  if (!isOtaSupported()) return null;
  try {
    if (!loadOtaAuto()) return null;
    if (navigator.onLine === false) return null;
    const now = Date.now();
    const last = Number(localStorage.getItem(CHECKED_AT_KEY) ?? 0);
    const elapsed = now - last;
    if (Number.isFinite(last) && elapsed >= 0 && elapsed < OTA_CHECK_INTERVAL_MS) {
      return null;
    }
    const retryAfter = Number(localStorage.getItem(RETRY_AFTER_KEY) ?? 0);
    if (Number.isFinite(retryAfter) && now < retryAfter) return null;
    const state = await WebBundle.getState();
    if (state.disabled) return null;
    if (loadOtaWifiOnly()) {
      const network = await WebBundle.getNetworkStatus().catch(() => null);
      if (!network || !network.online || !network.wifi || network.metered) {
        return null;
      }
    }
    const result = await checkForWebUpdate({ download: true });
    if (result.status === "up-to-date" || result.status === "ready") {
      localStorage.setItem(CHECKED_AT_KEY, String(Date.now()));
      localStorage.removeItem(RETRY_AFTER_KEY);
      notifyOtaState();
    } else if (
      result.status === "error" ||
      result.status === "rolled-back" ||
      result.status === "needs-app-update"
    ) {
      // Back off after transient or terminal states instead of retrying on
      // every launch; reset clears this for immediate rechecks.
      localStorage.setItem(RETRY_AFTER_KEY, String(Date.now() + ERROR_RETRY_MS));
    }
    return result;
  } catch {
    return null;
  }
}
