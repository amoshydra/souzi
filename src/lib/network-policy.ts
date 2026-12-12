/**
 * Download policy for optional, network-fetched content packs.
 *
 * Two rules drive everything here:
 * - A download never starts by itself on a connection that might cost the user
 *   money (mobile data, Data Saver, offline, or a connection we cannot read).
 * - A deferred download is remembered, so it can be resumed later instead of
 *   silently disappearing with a setup screen.
 *
 * The classification and decision functions are pure so they can be tested
 * without a browser. Storage and navigator access sit behind small adapters.
 */

export type ConnectionClass = "unmetered" | "metered" | "unknown";

export type ConnectionLike = {
  saveData?: boolean;
  effectiveType?: string;
  type?: string;
};

export type NavigatorLike = {
  onLine?: boolean;
  connection?: ConnectionLike;
};

export type NetworkSnapshot = {
  online: boolean;
  saveData: boolean;
  effectiveType: string | null;
  type: string | null;
  connectionClass: ConnectionClass;
};

export type DeferReason =
  | "offline"
  | "saveData"
  | "metered"
  | "unknown"
  | "userSkipped"
  | "quota";

export type DownloadPolicy = {
  /** Keep network downloads on unmetered connections. Defaults to on. */
  wifiOnly: boolean;
  /** Start saved packs by themselves on Wi-Fi. Off until the user opts in. */
  autoDownloadOnWifi: boolean;
};

export const DEFAULT_DOWNLOAD_POLICY: DownloadPolicy = {
  wifiOnly: true,
  autoDownloadOnWifi: false,
};

export const DOWNLOAD_WIFI_ONLY_KEY = "souzi-download-wifi-only";
export const DOWNLOAD_AUTO_WIFI_KEY = "souzi-download-auto-wifi";
export const PENDING_PACKS_KEY = "souzi-pending-packs";

export type PackId = "examples" | "related";

export const PACK_IDS: readonly PackId[] = ["examples", "related"];

export type PendingPack = {
  id: PackId;
  reason: DeferReason;
  deferredAt: string;
};

const SLOW_EFFECTIVE_TYPES = new Set(["slow-2g", "2g", "3g"]);

/**
 * Turn the browser's connection hints into one cautious class.
 *
 * `saveData` and an explicit cellular type always win. A slow effective type
 * (2g/3g) counts as metered even when the type is missing. Wi-Fi, Ethernet, and
 * a fast 4g estimate are unmetered. Anything else is `unknown`, which callers
 * must treat like a metered connection.
 */
export function classifyNetwork(input: {
  online?: boolean;
  connection?: ConnectionLike;
}): NetworkSnapshot {
  const online = input.online !== false;
  const saveData = input.connection?.saveData === true;
  const effectiveType = input.connection?.effectiveType || null;
  const type = input.connection?.type || null;

  let connectionClass: ConnectionClass;
  if (!online) {
    connectionClass = "unknown";
  } else if (saveData) {
    connectionClass = "metered";
  } else if (type === "cellular" || type === "bluetooth") {
    connectionClass = "metered";
  } else if (effectiveType && SLOW_EFFECTIVE_TYPES.has(effectiveType)) {
    connectionClass = "metered";
  } else if (type === "wifi" || type === "ethernet" || type === "wimax") {
    connectionClass = "unmetered";
  } else if (effectiveType === "4g") {
    // Desktop browsers often report `4g` without a type for a wired link.
    connectionClass = "unmetered";
  } else {
    connectionClass = "unknown";
  }

  return { online, saveData, effectiveType, type, connectionClass };
}

export function readNetworkSnapshot(
  navigatorLike: NavigatorLike | undefined = typeof navigator === "undefined"
    ? undefined
    : navigator,
): NetworkSnapshot {
  return classifyNetwork({
    online: navigatorLike?.onLine,
    connection: navigatorLike?.connection,
  });
}

/**
 * Why a download must wait, or `null` when it may start now.
 *
 * - `userInitiated` is a tap on an install button. It may use mobile data only
 *   when the user turned the Wi-Fi-only preference off.
 * - `userSkipped` and `quotaExceeded` are explicit non-network blockers.
 *
 * `unknown` connections are treated like metered ones: we do not guess.
 */
export function deferReason(
  snapshot: NetworkSnapshot,
  policy: DownloadPolicy,
  options: {
    userInitiated?: boolean;
    userSkipped?: boolean;
    quotaExceeded?: boolean;
  } = {},
): DeferReason | null {
  if (options.userSkipped) return "userSkipped";
  if (options.quotaExceeded) return "quota";
  if (!snapshot.online) return "offline";
  if (snapshot.saveData) return "saveData";
  if (snapshot.connectionClass === "unmetered") return null;
  if ((options.userInitiated ?? true) && !policy.wifiOnly) return null;
  return snapshot.connectionClass === "metered" ? "metered" : "unknown";
}

/** A user tap may start this download now. */
export function canDownloadNow(
  snapshot: NetworkSnapshot,
  policy: DownloadPolicy,
): boolean {
  return (
    deferReason(snapshot, policy, { userInitiated: true }) === null
  );
}

/**
 * A background download may start: explicit opt-in, online, unmetered, and no
 * Data Saver flag. `4g` alone is not enough here because Chrome reports it on
 * cellular connections too; automatic downloads need an explicit Wi-Fi or
 * Ethernet type. A user tap is still allowed on a fast 4g link.
 */
export function canAutoDownload(
  snapshot: NetworkSnapshot,
  policy: DownloadPolicy,
): boolean {
  const unmeteredType =
    snapshot.type === "wifi" ||
    snapshot.type === "ethernet" ||
    snapshot.type === "wimax";
  return (
    policy.autoDownloadOnWifi &&
    snapshot.online &&
    !snapshot.saveData &&
    snapshot.connectionClass === "unmetered" &&
    unmeteredType &&
    canDownloadNow(snapshot, policy)
  );
}

/* ------------------------------ persistence ------------------------------ */

export type StorageLike = Pick<
  Storage,
  "getItem" | "setItem" | "removeItem"
>;

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    // Some privacy modes throw when storage is touched.
    return null;
  }
}

export function readDownloadPolicy(
  storage: StorageLike | null = defaultStorage(),
): DownloadPolicy {
  if (!storage) return { ...DEFAULT_DOWNLOAD_POLICY };
  try {
    return {
      wifiOnly: storage.getItem(DOWNLOAD_WIFI_ONLY_KEY) !== "false",
      autoDownloadOnWifi:
        storage.getItem(DOWNLOAD_AUTO_WIFI_KEY) === "true",
    };
  } catch {
    return { ...DEFAULT_DOWNLOAD_POLICY };
  }
}

export function writeDownloadPolicy(
  policy: DownloadPolicy,
  storage: StorageLike | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(DOWNLOAD_WIFI_ONLY_KEY, String(policy.wifiOnly));
    storage.setItem(
      DOWNLOAD_AUTO_WIFI_KEY,
      String(policy.autoDownloadOnWifi),
    );
  } catch {
    // The current session can still honor the in-memory policy.
  }
}

function isPackId(value: unknown): value is PackId {
  return value === "examples" || value === "related";
}

function isDeferReason(value: unknown): value is DeferReason {
  return (
    value === "offline" ||
    value === "saveData" ||
    value === "metered" ||
    value === "unknown" ||
    value === "userSkipped" ||
    value === "quota"
  );
}

export function readPendingPacks(
  storage: StorageLike | null = defaultStorage(),
): PendingPack[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(PENDING_PACKS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((entry) => {
      if (!entry || typeof entry !== "object") return [];
      const candidate = entry as Partial<PendingPack>;
      if (!isPackId(candidate.id) || !isDeferReason(candidate.reason)) {
        return [];
      }
      return [
        {
          id: candidate.id,
          reason: candidate.reason,
          deferredAt:
            typeof candidate.deferredAt === "string"
              ? candidate.deferredAt
              : new Date(0).toISOString(),
        },
      ];
    });
  } catch {
    return [];
  }
}

function writePendingPacks(
  pending: PendingPack[],
  storage: StorageLike | null,
): void {
  if (!storage) return;
  try {
    if (pending.length === 0) {
      storage.removeItem(PENDING_PACKS_KEY);
    } else {
      storage.setItem(PENDING_PACKS_KEY, JSON.stringify(pending));
    }
  } catch {
    // A deferral still applies to this session without persistence.
  }
}

/** Remember that a pack is wanted but could not start right now. */
export function markPackDeferred(
  id: PackId,
  reason: DeferReason,
  storage: StorageLike | null = defaultStorage(),
): PendingPack[] {
  const pending = readPendingPacks(storage);
  const next: PendingPack[] = pending.filter((entry) => entry.id !== id);
  next.push({ id, reason, deferredAt: new Date().toISOString() });
  writePendingPacks(next, storage);
  return next;
}

/** A pack finished installing, or the user dismissed the reminder. */
export function clearPendingPack(
  id: PackId,
  storage: StorageLike | null = defaultStorage(),
): PendingPack[] {
  const next = readPendingPacks(storage).filter((entry) => entry.id !== id);
  writePendingPacks(next, storage);
  return next;
}

/**
 * Best-effort storage check for a known download size. Unknown quota returns
 * `true` so the network policy remains the only blocker in old browsers.
 */
export async function hasStorageRoom(bytes: number): Promise<boolean> {
  if (!Number.isFinite(bytes) || bytes <= 0) return true;
  try {
    const estimate = await navigator.storage?.estimate?.();
    if (!estimate || estimate.quota === undefined) return true;
    const available = estimate.quota - (estimate.usage ?? 0);
    return available > bytes;
  } catch {
    return true;
  }
}

/** Subscribe to online/offline and connection changes. */
export function subscribeToNetwork(
  listener: () => void,
): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("online", listener);
  window.addEventListener("offline", listener);
  const connection = (
    navigator as Navigator & { connection?: ConnectionLike & {
      addEventListener?: (type: string, listener: () => void) => void;
      removeEventListener?: (type: string, listener: () => void) => void;
    } }
  ).connection;
  connection?.addEventListener?.("change", listener);
  return () => {
    window.removeEventListener("online", listener);
    window.removeEventListener("offline", listener);
    connection?.removeEventListener?.("change", listener);
  };
}
