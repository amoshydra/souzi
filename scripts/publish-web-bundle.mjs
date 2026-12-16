import {
  createPrivateKey,
  createPublicKey,
  createSign,
  createVerify,
  createHash,
} from "node:crypto";
import { readFileSync, readdirSync, statSync, mkdirSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { zipSync, strToU8 } from "fflate";

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

const distDir = arg("dist", "dist");
const outDir = arg("out", "ota-out");
const PINNED_PUBLIC_KEY_SPKI_B64 =
  "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEDWrtt+k/LNoPw5XUJbkpnXdR4zk07OC1KvIDAknIgrnSJl1rpCUgSPkBWUOvgXYtKNXDFXrvzLXcw/GCHoNXZg==";
const OTA_KEY_ID = "ota-1";
const urlBase = (
  process.env.OTA_BUNDLE_URL_BASE ||
  "https://amoshydra.github.io/souzi/android/bundles"
).replace(/\/+$/, "");

const bundleInfo = JSON.parse(
  readFileSync(join(distDir, "web-bundle.json"), "utf8"),
);

function collect(dir) {
  const files = {};
  const walk = (current) => {
    for (const name of readdirSync(current).sort()) {
      const full = join(current, name);
      if (statSync(full).isDirectory()) {
        walk(full);
      } else {
        const rel = relative(dir, full).split(sep).join("/");
        // The bundled core dictionary ships with the APK; the native
        // installer copies just this file into each staged bundle so updates
        // stay small while other data files can still ship over the air.
        if (
          rel === "data/ecdict-core.json.gz" ||
          rel === "data/ecdict-core.json"
        ) {
          continue;
        }
        files[rel] = new Uint8Array(readFileSync(full));
      }
    }
  };
  walk(dir);
  return files;
}

function loadPrivateKey() {
  try {
    if (process.env.OTA_SIGNING_KEY) {
      const raw = process.env.OTA_SIGNING_KEY.trim();
      if (raw.includes("-----BEGIN")) return createPrivateKey(raw);
      const rawBytes = Buffer.from(raw, "base64");
      const decoded = rawBytes.toString("utf8");
      if (decoded.includes("-----BEGIN")) return createPrivateKey(decoded);
      try {
        return createPrivateKey({ key: rawBytes, format: "der", type: "pkcs8" });
      } catch {
        return createPrivateKey({ key: rawBytes, format: "der", type: "sec1" });
      }
    }
    const file = process.env.OTA_SIGNING_KEY_FILE;
    if (file) return createPrivateKey(readFileSync(file));
  } catch (error) {
    console.error(`Could not load OTA signing key: ${error.message}`);
    process.exit(1);
  }
  return null;
}

const privateKey = loadPrivateKey();
if (!privateKey) {
  console.error("OTA_SIGNING_KEY or OTA_SIGNING_KEY_FILE is required");
  process.exit(1);
}

const bundleId = process.env.WEB_BUNDLE_ID || bundleInfo.bundleId;
if (
  !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(bundleId) ||
  bundleId !== bundleInfo.bundleId
) {
  console.error(
    `Invalid bundle id or mismatch with dist/web-bundle.json: ${bundleId}`,
  );
  process.exit(1);
}

const bundleUrlBase = new URL(urlBase);
if (
  bundleUrlBase.protocol !== "https:" ||
  bundleUrlBase.hostname !== "amoshydra.github.io" ||
  (bundleUrlBase.port !== "" && bundleUrlBase.port !== "443") ||
  bundleUrlBase.username !== "" ||
  bundleUrlBase.password !== "" ||
  bundleUrlBase.search !== "" ||
  bundleUrlBase.hash !== "" ||
  bundleUrlBase.pathname.replace(/\/+$/, "") !== "/souzi/android/bundles"
) {
  console.error(`Disallowed OTA_BUNDLE_URL_BASE: ${urlBase}`);
  process.exit(1);
}

const buildNumber = Number(bundleInfo.buildNumber || 0);
if (!Number.isInteger(buildNumber) || buildNumber < 1 || buildNumber > 2147483647) {
  console.error("dist/web-bundle.json has no valid buildNumber (set WEB_BUILD_NUMBER)");
  process.exit(1);
}
if (
  bundleInfo.schema !== 1 ||
  typeof bundleInfo.version !== "string" ||
  bundleInfo.version.length === 0 ||
  typeof bundleInfo.gitSha !== "string" ||
  bundleInfo.gitSha.length === 0 ||
  typeof bundleInfo.builtAt !== "string" ||
  bundleInfo.builtAt.length === 0 ||
  !Number.isInteger(bundleInfo.minBridge) ||
  bundleInfo.minBridge < 0 ||
  !Number.isInteger(bundleInfo.dbVersion) ||
  bundleInfo.dbVersion < 0
) {
  console.error("dist/web-bundle.json is missing required metadata");
  process.exit(1);
}

const derivedPublicKey = createPublicKey(privateKey);
const derivedSpki = derivedPublicKey
  .export({ type: "spki", format: "der" })
  .toString("base64");
if (derivedSpki !== PINNED_PUBLIC_KEY_SPKI_B64) {
  console.error(
    "OTA_SIGNING_KEY does not match the public key pinned in the app",
  );
  process.exit(1);
}

const minNativeVersionCode = Number(bundleInfo.minNativeVersionCode || 0);
if (
  !Number.isInteger(minNativeVersionCode) ||
  minNativeVersionCode < 0 ||
  minNativeVersionCode > 2147483647
) {
  console.error("Invalid minNativeVersionCode");
  process.exit(1);
}
const keyId = process.env.OTA_KEY_ID || OTA_KEY_ID;
if (keyId !== OTA_KEY_ID) {
  console.error(`Unsupported OTA_KEY_ID: ${keyId}`);
  process.exit(1);
}

const MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024;
const MAX_UNZIPPED_BYTES = 60 * 1024 * 1024;
const files = collect(distDir);
const unzippedBytes = Object.values(files).reduce(
  (total, bytes) => total + bytes.byteLength,
  0,
);
if (unzippedBytes > MAX_UNZIPPED_BYTES) {
  console.error(
    `Bundle contents are too large: ${unzippedBytes} bytes exceeds ${MAX_UNZIPPED_BYTES}`,
  );
  process.exit(1);
}
const zipped = zipSync(files, { level: 6, mtime: Date.UTC(2026, 0, 1) });
const zipBytes = Buffer.from(zipped);
if (zipBytes.length > MAX_DOWNLOAD_BYTES) {
  console.error(
    `Bundle archive is too large: ${zipBytes.length} bytes exceeds ${MAX_DOWNLOAD_BYTES}`,
  );
  process.exit(1);
}
const sha256 = createHash("sha256").update(zipBytes).digest("hex");
const url = `${urlBase}/${bundleId}.zip`;

const manifest = {
  schema: bundleInfo.schema,
  bundleId,
  version: bundleInfo.version,
  gitSha: bundleInfo.gitSha,
  builtAt: bundleInfo.builtAt,
  buildNumber,
  minBridge: bundleInfo.minBridge,
  minNativeVersionCode,
  dbVersion: bundleInfo.dbVersion,
  url,
  bytes: zipBytes.length,
  sha256,
  keyId,
};

const payload = [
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

const signer = createSign("sha256");
signer.update(payload);
signer.end();
const signature = signer.sign({
  key: privateKey,
  dsaEncoding: "ieee-p1363",
}).toString("base64");

const verifier = createVerify("sha256");
verifier.update(payload);
verifier.end();
const valid = verifier.verify(
  {
    key: createPublicKey(
      "-----BEGIN PUBLIC KEY-----\n" +
        PINNED_PUBLIC_KEY_SPKI_B64 +
        "\n-----END PUBLIC KEY-----",
    ),
    dsaEncoding: "ieee-p1363",
  },
  Buffer.from(signature, "base64"),
);
if (!valid) {
  console.error("Signature self-check failed");
  process.exit(1);
}

mkdirSync(join(outDir, "bundles"), { recursive: true });
writeFileSync(join(outDir, "bundles", `${bundleId}.zip`), zipBytes);
writeFileSync(
  join(outDir, "latest.json"),
  JSON.stringify({ ...manifest, signature }, null, 2) + "\n",
);

console.log(
  `Published ${bundleId}: ${zipBytes.length} bytes, sha256 ${sha256}`,
);
