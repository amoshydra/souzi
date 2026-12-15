import { describe, expect, it } from "vitest";
import {
  isValidOtaManifest,
  manifestSigningPayload,
  verifyOtaManifest,
  type OtaManifest,
} from "../lib/web-update";

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

async function makeSignedManifest(): Promise<{
  manifest: OtaManifest;
  publicKeySpkiB64: string;
}> {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const publicKeySpkiB64 = toBase64(
    new Uint8Array(await crypto.subtle.exportKey("spki", pair.publicKey)),
  );
  const unsigned = {
    schema: 1,
    bundleId: "web-123-abc1234",
    version: "0.3.14",
    gitSha: "abc1234",
    builtAt: "2026-12-15T00:00:00Z",
    buildNumber: 50,
    minBridge: 1,
    minNativeVersionCode: 0,
    dbVersion: 9,
    url: "https://amoshydra.github.io/souzi/android/bundles/web-123-abc1234.zip",
    bytes: 1234,
    sha256: "a".repeat(64),
    keyId: "ota-1",
  };
  const signature = toBase64(
    new Uint8Array(
      await crypto.subtle.sign(
        { name: "ECDSA", hash: "SHA-256" },
        pair.privateKey,
        new TextEncoder().encode(manifestSigningPayload(unsigned)),
      ),
    ),
  );
  return {
    manifest: { ...unsigned, signature },
    publicKeySpkiB64,
  };
}

describe("OTA manifest", () => {
  it("verifies a correctly signed manifest", async () => {
    const { manifest, publicKeySpkiB64 } = await makeSignedManifest();
    expect(isValidOtaManifest(manifest)).toBe(true);
    await expect(
      verifyOtaManifest(manifest, publicKeySpkiB64),
    ).resolves.toBe(true);
  });

  it("rejects a manifest tampered after signing", async () => {
    const { manifest, publicKeySpkiB64 } = await makeSignedManifest();
    const tampered = { ...manifest, bytes: manifest.bytes + 1 };
    await expect(
      verifyOtaManifest(tampered, publicKeySpkiB64),
    ).resolves.toBe(false);
  });

  it("rejects an unknown signing key id", async () => {
    const { manifest, publicKeySpkiB64 } = await makeSignedManifest();
    await expect(
      verifyOtaManifest({ ...manifest, keyId: "ota-9" }, publicKeySpkiB64),
    ).resolves.toBe(false);
  });

  it("rejects bundles from another host", async () => {
    const { manifest } = await makeSignedManifest();
    expect(
      isValidOtaManifest({
        ...manifest,
        url: "https://example.com/bundle.zip",
      }),
    ).toBe(false);
  });

  it("rejects non-zip and malformed checksum values", async () => {
    const { manifest } = await makeSignedManifest();
    expect(
      isValidOtaManifest({
        ...manifest,
        url: "https://amoshydra.github.io/souzi/android/bundles/x.txt",
      }),
    ).toBe(false);
    expect(isValidOtaManifest({ ...manifest, sha256: "xyz" })).toBe(false);
    expect(isValidOtaManifest({ ...manifest, schema: 2 })).toBe(false);
  });
});

import { evaluateOtaManifest, type WebBundleState } from "../lib/web-update";

function state(overrides: Partial<WebBundleState> = {}): WebBundleState {
  return {
    activeId: "",
    activePath: "",
    previousId: "",
    pendingId: "",
    bundledId: "web-old0001",
    bundledVersion: "0.3.14",
    bundledSha: "old0001",
    bundledDbVersion: 9,
    bundledBuiltAt: "2026-12-10T00:00:00Z",
    bundledBuildNumber: 0,
    activeBuiltAt: "",
    activeBuildNumber: 0,
    bridgeVersion: 1,
    nativeVersionCode: 100117,
    failedIds: [],
    ...overrides,
  };
}

describe("OTA decisions", () => {
  it("accepts a newer compatible bundle", async () => {
    const { manifest } = await makeSignedManifest();
    expect(evaluateOtaManifest(manifest, state())).toBe("available");
  });

  it("rejects a dbVersion mismatch", async () => {
    const { manifest } = await makeSignedManifest();
    expect(
      evaluateOtaManifest({ ...manifest, dbVersion: 10 }, state()),
    ).toBe("needs-app-update");
  });

  it("rejects a bundle needing a newer bridge or app", async () => {
    const { manifest } = await makeSignedManifest();
    expect(
      evaluateOtaManifest({ ...manifest, minBridge: 2 }, state()),
    ).toBe("needs-app-update");
    expect(
      evaluateOtaManifest({ ...manifest, minNativeVersionCode: 100118 }, state()),
    ).toBe("needs-app-update");
  });

  it("orders releases by build number, not wall-clock timestamps", async () => {
    const { manifest } = await makeSignedManifest();
    expect(
      evaluateOtaManifest(manifest, state({ bundledBuildNumber: 51 })),
    ).toBe("up-to-date");
    // A clock-skewed older builtAt must not suppress a newer build number.
    expect(
      evaluateOtaManifest(
        { ...manifest, builtAt: "2020-01-01T00:00:00Z" },
        state({ bundledBuildNumber: 10 }),
      ),
    ).toBe("available");
    // A newer APK with a newer DB version must not call an older manifest
    // "needs app update".
    expect(
      evaluateOtaManifest(
        { ...manifest, buildNumber: 10, dbVersion: 8 },
        state({ bundledDbVersion: 10, bundledBuildNumber: 50 }),
      ),
    ).toBe("up-to-date");
  });

  it("respects failed ids, pending bundles and the active bundle", async () => {
    const { manifest } = await makeSignedManifest();
    expect(
      evaluateOtaManifest(manifest, state({ failedIds: [manifest.bundleId] })),
    ).toBe("rolled-back");
    expect(
      evaluateOtaManifest(
        manifest,
        state({
          failedIds: [manifest.bundleId],
          bundledBuildNumber: 100,
        }),
      ),
    ).toBe("up-to-date");
    expect(
      evaluateOtaManifest(
        manifest,
        state({ activeId: "web-other", pendingId: "web-other" }),
      ),
    ).toBe("ready");
    expect(
      evaluateOtaManifest(
        manifest,
        state({
          activeId: manifest.bundleId,
          bundledId: "web-old0001",
          activeBuiltAt: manifest.builtAt,
        }),
      ),
    ).toBe("up-to-date");
  });

  it("rejects reserved bundle ids", async () => {
    const { manifest } = await makeSignedManifest();
    for (const bad of [".", "..", ".hidden", "foo.staging", "a/b"]) {
      expect(isValidOtaManifest({ ...manifest, bundleId: bad })).toBe(false);
    }
  });
});
