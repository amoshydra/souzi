import { readFileSync } from "node:fs";

function read(path) {
  return readFileSync(path, "utf8");
}

function match(source, pattern, label) {
  const found = source.match(pattern);
  if (!found) {
    console.error(`Could not find ${label}`);
    process.exit(1);
  }
  return found[1];
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

const ts = read("src/lib/ota-config.ts");
const java = read("android/app/src/main/java/com/amoshydra/souzi/WebUpdater.java");
const script = read("scripts/publish-web-bundle.mjs");

const javaKey = match(
  java,
  /OTA_PUBLIC_KEY_SPKI_B64\s*=\s*"([^"]+)"/,
  "Java public key",
);
const scriptKey = match(
  script,
  /PINNED_PUBLIC_KEY_SPKI_B64\s*=\s*"([^"]+)"/,
  "publish script public key",
);
if (javaKey !== scriptKey) fail("OTA public key copies do not match");

const javaKeyId = match(java, /OTA_KEY_ID\s*=\s*"([^"]+)"/, "Java key id");
const scriptKeyId = match(
  script,
  /OTA_KEY_ID\s*=\s*"([^"]+)"/,
  "publish script key id",
);
if (javaKeyId !== scriptKeyId) fail("OTA key ids do not match");

const tsBridge = match(ts, /OTA_BRIDGE_VERSION\s*=\s*(\d+)/, "TS bridge version");
const javaBridge = match(java, /BRIDGE_VERSION\s*=\s*(\d+)/, "Java bridge version");
if (tsBridge !== javaBridge) fail("OTA bridge versions do not match");

const tsSchema = match(ts, /OTA_SCHEMA\s*=\s*(\d+)/, "TS schema");
if (
  tsSchema !== "1" ||
  !java.includes('requireInt(m, "schema", 1, 1, "INCOMPATIBLE")') ||
  !script.includes("bundleInfo.schema !== 1")
) {
  fail("OTA schema constants do not match");
}

function fieldsFrom(source, pattern) {
  return [...source.matchAll(pattern)].map((m) => m[1]);
}

const scriptPayloadStart = script.indexOf("const payload = [");
const scriptFields = fieldsFrom(
  script.slice(scriptPayloadStart, script.indexOf("].join", scriptPayloadStart)),
  /manifest\.(\w+)/g,
);
const javaCanonicalStart = java.indexOf("private static String canonicalManifest");
const javaFields = fieldsFrom(
  java.slice(
    javaCanonicalStart,
    java.indexOf("private static byte[] p1363ToDer", javaCanonicalStart),
  ),
  /opt(?:Int|Long|String)\("(\w+)"/g,
);
if (
  scriptFields.length === 0 ||
  JSON.stringify(scriptFields) !== JSON.stringify(javaFields)
) {
  fail(
    `Signed manifest field order differs between Java and publish script\n  script: ${scriptFields.join(",")}\n  Java: ${javaFields.join(",")}`,
  );
}

const endpoint = match(
  java,
  /BUNDLE_ENDPOINT\s*=\s*"([^"]+)"/,
  "Java bundle endpoint",
);
const host = match(java, /ALLOWED_HOST\s*=\s*"([^"]+)"/, "Java allowed host");
const bundleBase = `https://${host}/souzi/android/bundles`;
if (endpoint !== `https://${host}/souzi/android/latest.json`) {
  fail("Java manifest endpoint does not match the allowed host");
}
if (!script.includes(`"${bundleBase}"`)) {
  fail("publish script bundle URL base does not match Java");
}
if (
  !java.includes('"/souzi/android/bundles/"') ||
  !java.includes('"/souzi/android/latest.json"') ||
  !script.includes('"/souzi/android/bundles"')
) {
  fail("OTA URL path constants do not match");
}

function byteConstant(source, pattern, label) {
  const expression = match(source, pattern, label).replace(/_/g, "");
  const factors = expression.split("*").map((part) => {
    const text = part.trim().replace(/L$/, "");
    if (!/^\d+$/.test(text)) fail(`Invalid ${label}: ${expression}`);
    return Number(text);
  });
  if (factors.length === 0) fail(`Invalid ${label}: ${expression}`);
  return factors.reduce((total, factor) => total * factor, 1);
}

const javaMaxDownload = byteConstant(
  java,
  /MAX_DOWNLOAD_BYTES\s*=\s*([^;]+);/,
  "Java max download size",
);
const scriptMaxDownload = byteConstant(
  script,
  /const MAX_DOWNLOAD_BYTES\s*=\s*([^;]+);/,
  "publish script max download size",
);
const javaMaxUnzipped = byteConstant(
  java,
  /MAX_UNZIPPED_BYTES\s*=\s*([^;]+);/,
  "Java max unzipped size",
);
const scriptMaxUnzipped = byteConstant(
  script,
  /const MAX_UNZIPPED_BYTES\s*=\s*([^;]+);/,
  "publish script max unzipped size",
);
if (javaMaxDownload !== scriptMaxDownload || javaMaxUnzipped !== scriptMaxUnzipped) {
  fail("OTA bundle size caps do not match");
}

console.log(
  "OTA config copies match:",
  javaKeyId,
  "bridge",
  tsBridge,
  "payload",
  javaFields.join(","),
  "endpoint",
  endpoint,
);
