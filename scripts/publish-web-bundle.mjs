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
        // The bundled core/data files ship with the APK; the native installer
        // copies them into each staged bundle so updates stay small.
        if (rel === "data" || rel.startsWith("data/")) continue;
        files[rel] = new Uint8Array(readFileSync(full));
      }
    }
  };
  walk(dir);
  return files;
}

function loadPrivateKey() {
  if (process.env.OTA_SIGNING_KEY) {
    const raw = process.env.OTA_SIGNING_KEY.trim();
    const pem = raw.includes("BEGIN PRIVATE KEY")
      ? raw
      : Buffer.from(raw, "base64").toString("utf8");
    return createPrivateKey(pem);
  }
  const file = process.env.OTA_SIGNING_KEY_FILE;
  if (file) return createPrivateKey(readFileSync(file));
  return null;
}

const privateKey = loadPrivateKey();
if (!privateKey) {
  console.error("OTA_SIGNING_KEY or OTA_SIGNING_KEY_FILE is required");
  process.exit(1);
}

const bundleId = process.env.WEB_BUNDLE_ID || bundleInfo.bundleId;
if (!/^[A-Za-z0-9._-]+$/.test(bundleId)) {
  console.error(`Invalid bundle id: ${bundleId}`);
  process.exit(1);
}

const zipped = zipSync(collect(distDir), { level: 6, mtime: Date.UTC(2026, 0, 1) });
const zipBytes = Buffer.from(zipped);
const sha256 = createHash("sha256").update(zipBytes).digest("hex");
const url = `${urlBase}/${bundleId}.zip`;

const manifest = {
  schema: 1,
  bundleId,
  version: bundleInfo.version,
  gitSha: bundleInfo.gitSha,
  builtAt: bundleInfo.builtAt,
  minBridge: bundleInfo.minBridge,
  minNativeVersionCode: Number(process.env.OTA_MIN_NATIVE_VERSION_CODE || 0),
  dbVersion: bundleInfo.dbVersion,
  url,
  bytes: zipBytes.length,
  sha256,
  keyId: process.env.OTA_KEY_ID || "ota-1",
};

const payload = [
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
    key: createPublicKey(privateKey),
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
