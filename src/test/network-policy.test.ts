import { describe, expect, it } from "vitest";
import {
  DEFAULT_DOWNLOAD_POLICY,
  canAutoDownload,
  canDownloadNow,
  classifyNetwork,
  clearPendingPack,
  deferReason,
  markPackDeferred,
  readDownloadPolicy,
  readNetworkSnapshot,
  readPendingPacks,
  writeDownloadPolicy,
  type DownloadPolicy,
  type StorageLike,
} from "../lib/network-policy";

function memoryStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
}

const wifi = classifyNetwork({
  online: true,
  connection: { type: "wifi", effectiveType: "4g" },
});
const ethernet = classifyNetwork({
  online: true,
  connection: { type: "ethernet" },
});
const cellular = classifyNetwork({
  online: true,
  connection: { type: "cellular", effectiveType: "4g" },
});
const fastOnly = classifyNetwork({
  online: true,
  connection: { effectiveType: "4g" },
});
const unknown = classifyNetwork({ online: true });
const offline = classifyNetwork({ online: false, connection: { type: "wifi" } });

const allowWifiOnly: DownloadPolicy = { ...DEFAULT_DOWNLOAD_POLICY };
const allowMobile: DownloadPolicy = {
  wifiOnly: false,
  autoDownloadOnWifi: false,
};
const autoOnWifi: DownloadPolicy = {
  wifiOnly: true,
  autoDownloadOnWifi: true,
};

describe("classifyNetwork", () => {
  it("maps explicit connection hints", () => {
    expect(wifi.connectionClass).toBe("unmetered");
    expect(ethernet.connectionClass).toBe("unmetered");
    expect(cellular.connectionClass).toBe("metered");
    expect(fastOnly.connectionClass).toBe("unmetered");
    expect(unknown.connectionClass).toBe("unknown");
    expect(offline.connectionClass).toBe("unknown");
    expect(offline.online).toBe(false);
  });

  it("treats saveData as metered even on Wi-Fi", () => {
    const saved = classifyNetwork({
      online: true,
      connection: { saveData: true, type: "wifi" },
    });
    expect(saved.connectionClass).toBe("metered");
    expect(saved.saveData).toBe(true);
  });

  it("treats 2g and 3g as metered", () => {
    for (const effectiveType of ["slow-2g", "2g", "3g"]) {
      expect(
        classifyNetwork({
          online: true,
          connection: { effectiveType },
        }).connectionClass,
      ).toBe("metered");
    }
  });
});

describe("deferReason", () => {
  it("reports offline before anything else", () => {
    expect(
      deferReason(offline, allowMobile, { userInitiated: true }),
    ).toBe("offline");
  });

  it("reports saveData and metered connections", () => {
    const saved = classifyNetwork({
      online: true,
      connection: { saveData: true, type: "wifi" },
    });
    expect(deferReason(saved, allowMobile)).toBe("saveData");
    expect(deferReason(cellular, allowWifiOnly)).toBe("metered");
  });

  it("treats an unknown connection as metered for taps", () => {
    expect(deferReason(unknown, allowWifiOnly)).toBe("unknown");
  });

  it("allows a tap on Wi-Fi and on a fast 4g link", () => {
    expect(deferReason(wifi, allowWifiOnly)).toBeNull();
    expect(deferReason(fastOnly, allowWifiOnly)).toBeNull();
  });

  it("allows mobile data only after the user turns Wi-Fi-only off", () => {
    expect(deferReason(cellular, allowWifiOnly)).toBe("metered");
    expect(deferReason(cellular, allowMobile)).toBeNull();
  });

  it("reports explicit user and quota blockers", () => {
    expect(deferReason(wifi, allowMobile, { userSkipped: true })).toBe(
      "userSkipped",
    );
    expect(deferReason(wifi, allowMobile, { quotaExceeded: true })).toBe(
      "quota",
    );
  });

  it("matches canDownloadNow", () => {
    expect(canDownloadNow(wifi, allowWifiOnly)).toBe(true);
    expect(canDownloadNow(cellular, allowWifiOnly)).toBe(false);
    expect(canDownloadNow(cellular, allowMobile)).toBe(true);
    expect(canDownloadNow(offline, allowMobile)).toBe(false);
  });
});

describe("canAutoDownload", () => {
  it("requires an explicit opt-in", () => {
    expect(canAutoDownload(wifi, allowWifiOnly)).toBe(false);
  });

  it("allows Wi-Fi/Ethernet only when opted in", () => {
    expect(canAutoDownload(wifi, autoOnWifi)).toBe(true);
    expect(canAutoDownload(ethernet, autoOnWifi)).toBe(true);
  });

  it("never auto-downloads on cellular, 4g without a type, or unknown", () => {
    expect(canAutoDownload(cellular, autoOnWifi)).toBe(false);
    expect(canAutoDownload(fastOnly, autoOnWifi)).toBe(false);
    expect(canAutoDownload(unknown, autoOnWifi)).toBe(false);
    expect(canAutoDownload(offline, autoOnWifi)).toBe(false);
  });

  it("never auto-downloads when saveData is on", () => {
    const saved = classifyNetwork({
      online: true,
      connection: { saveData: true, type: "wifi" },
    });
    expect(canAutoDownload(saved, autoOnWifi)).toBe(false);
  });
});

describe("readNetworkSnapshot", () => {
  it("reads navigator-like input", () => {
    expect(
      readNetworkSnapshot({
        onLine: true,
        connection: { type: "cellular", effectiveType: "3g" },
      }).connectionClass,
    ).toBe("metered");
    expect(readNetworkSnapshot({ onLine: false }).online).toBe(false);
    expect(readNetworkSnapshot(undefined).connectionClass).toBe("unknown");
  });
});

describe("download policy persistence", () => {
  it("defaults to Wi-Fi only with automatic downloads off", () => {
    const storage = memoryStorage();
    expect(readDownloadPolicy(storage)).toEqual(DEFAULT_DOWNLOAD_POLICY);
    expect(DEFAULT_DOWNLOAD_POLICY).toEqual({
      wifiOnly: true,
      autoDownloadOnWifi: false,
    });
  });

  it("round-trips both preferences", () => {
    const storage = memoryStorage();
    writeDownloadPolicy(
      { wifiOnly: false, autoDownloadOnWifi: true },
      storage,
    );
    expect(readDownloadPolicy(storage)).toEqual({
      wifiOnly: false,
      autoDownloadOnWifi: true,
    });
  });

  it("falls back safely when storage is unavailable", () => {
    expect(readDownloadPolicy(null)).toEqual(DEFAULT_DOWNLOAD_POLICY);
    expect(readPendingPacks(null)).toEqual([]);
  });
});

describe("pending pack persistence", () => {
  it("remembers, replaces, and clears a deferred pack", () => {
    const storage = memoryStorage();
    markPackDeferred("examples", "metered", storage);
    const afterFirst = markPackDeferred("examples", "saveData", storage);
    expect(afterFirst).toHaveLength(1);
    expect(afterFirst[0].reason).toBe("saveData");

    markPackDeferred("related", "offline", storage);
    const pending = readPendingPacks(storage);
    expect(pending.map((entry) => entry.id).sort()).toEqual([
      "examples",
      "related",
    ]);

    const afterClear = clearPendingPack("examples", storage);
    expect(afterClear.map((entry) => entry.id)).toEqual(["related"]);
    expect(readPendingPacks(storage).map((entry) => entry.id)).toEqual([
      "related",
    ]);
  });

  it("ignores malformed stored data", () => {
    const storage = memoryStorage();
    storage.setItem("souzi-pending-packs", "not json");
    expect(readPendingPacks(storage)).toEqual([]);
    storage.setItem(
      "souzi-pending-packs",
      JSON.stringify([{ id: "unknown", reason: "metered" }]),
    );
    expect(readPendingPacks(storage)).toEqual([]);
  });
});
