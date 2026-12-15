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
const AUTO_KEY = "souzi-ota-auto";
const WIFI_ONLY_KEY = "souzi-ota-wifi-only";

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

export async function getOtaNetworkStatus(): Promise<OtaNetworkStatus | null> {
  if (!isOtaSupported()) return null;
  try {
    return await WebBundle.getNetworkStatus();
  } catch {
    return null;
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
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

export function isValidOtaManifest(value: unknown): value is OtaManifest {
  if (!value || typeof value !== "object") return false;
  const m = value as Record<string, unknown>;
  if (m.schema !== OTA_SCHEMA) return false;
  if (!isString(m.bundleId) || !/^[A-Za-z0-9._-]+$/.test(m.bundleId)) {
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
    !isInt(m.minBridge) ||
    !isInt(m.minNativeVersionCode) ||
    !isInt(m.dbVersion) ||
    !isInt(m.bytes) ||
    m.bytes <= 0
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
  const response = await fetch(`${endpoint}${separator}t=${Date.now()}`, {
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`manifest HTTP ${response.status}`);
  const value: unknown = await response.json();
  if (!isValidOtaManifest(value)) throw new Error("manifest is malformed");
  if (!(await verifyOtaManifest(value, publicKeySpkiB64))) {
    throw new Error("manifest signature is invalid");
  }
  return value;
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
    state.pendingId &&
      state.activeId &&
      state.pendingId === state.activeId,
  );
}

export async function checkForWebUpdate(options?: {
  download?: boolean;
  endpoint?: string;
  publicKeySpkiB64?: string;
  manifest?: OtaManifest;
}): Promise<OtaCheckResult> {
  if (!isOtaSupported()) return { status: "unsupported" };
  try {
    const state = await WebBundle.getState();
    if (state.disabled) return { status: "unsupported" };
    const manifest =
      options?.manifest ??
      (await fetchOtaManifest(options?.endpoint, options?.publicKeySpkiB64));

    if (state.failedIds.includes(manifest.bundleId)) {
      return { status: "rolled-back", manifest, state };
    }

    const currentId = state.activeId || state.bundledId;
    if (manifest.bundleId === currentId) {
      return {
        status: isPendingReady(state) ? "ready" : "up-to-date",
        manifest,
        state,
      };
    }
    if (state.pendingId === manifest.bundleId) {
      return { status: "ready", manifest, state };
    }
    if (
      manifest.minBridge > state.bridgeVersion ||
      manifest.minBridge > OTA_BRIDGE_VERSION ||
      manifest.minNativeVersionCode > state.nativeVersionCode
    ) {
      return { status: "needs-app-update", manifest, state };
    }

    if (options?.download === false) {
      return { status: "available", manifest, state };
    }

    await WebBundle.stage({ manifest });
    await WebBundle.activate({ bundleId: manifest.bundleId, reload: false });
    const nextState = await WebBundle.getState();
    return { status: "ready", manifest, state: nextState };
  } catch (error) {
    return {
      status: "error",
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function applyPendingWebUpdate(): Promise<void> {
  if (!isOtaSupported()) return;
  const state = await WebBundle.getState();
  if (!state.pendingId || state.pendingId !== state.activeId) return;
  await WebBundle.activate({ bundleId: state.pendingId, reload: true });
}

export async function resetToBundledWeb(): Promise<void> {
  if (!isOtaSupported()) return;
  await WebBundle.reset();
}

/** Background check at most once per interval. Never throws. */
export async function autoCheckForWebUpdate(): Promise<OtaCheckResult | null> {
  if (!isOtaSupported()) return null;
  try {
    if (!loadOtaAuto()) return null;
    if (navigator.onLine === false) return null;
    const state = await WebBundle.getState();
    if (state.disabled) return null;
    if (loadOtaWifiOnly()) {
      const network = await WebBundle.getNetworkStatus().catch(() => null);
      if (!network || !network.online || !network.wifi) return null;
    }
    const last = Number(localStorage.getItem(CHECKED_AT_KEY) ?? 0);
    if (Number.isFinite(last) && Date.now() - last < OTA_CHECK_INTERVAL_MS) {
      return null;
    }
    localStorage.setItem(CHECKED_AT_KEY, String(Date.now()));
    return await checkForWebUpdate({ download: true });
  } catch {
    return null;
  }
}
