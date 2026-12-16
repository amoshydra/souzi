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

const ts = read("src/lib/ota-config.ts");
const webUpdate = read("src/lib/web-update.ts");
const java = read(
  "android/app/src/main/java/com/amoshydra/souzi/WebBundlePlugin.java",
);
const script = read("scripts/publish-web-bundle.mjs");

const tsKey = match(ts, /OTA_PUBLIC_KEY_SPKI_B64\s*=\s*"([^"]+)"/, "TS public key");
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

if (tsKey !== javaKey || tsKey !== scriptKey) {
  console.error("OTA public key copies do not match");
  process.exit(1);
}

const tsKeyId = match(ts, /OTA_KEY_ID\s*=\s*"([^"]+)"/, "TS key id");
const javaKeyId = match(java, /OTA_KEY_ID\s*=\s*"([^"]+)"/, "Java key id");
const scriptKeyId = match(
  script,
  /OTA_KEY_ID\s*=\s*"([^"]+)"/,
  "publish script key id",
);
if (tsKeyId !== javaKeyId || tsKeyId !== scriptKeyId) {
  console.error("OTA key ids do not match");
  process.exit(1);
}

const tsBridge = match(ts, /OTA_BRIDGE_VERSION\s*=\s*(\d+)/, "TS bridge version");
const javaBridge = match(java, /BRIDGE_VERSION\s*=\s*(\d+)/, "Java bridge version");
if (tsBridge !== javaBridge) {
  console.error("OTA bridge versions do not match");
  process.exit(1);
}

function fieldsFrom(source, pattern) {
  return [...source.matchAll(pattern)].map((m) => m[1]);
}

const tsPayloadStart = webUpdate.indexOf("export function manifestSigningPayload");
const tsFields = fieldsFrom(
  webUpdate.slice(
    tsPayloadStart,
    webUpdate.indexOf("].join", tsPayloadStart),
  ),
  /manifest\.(\w+)/g,
);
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
const expected = JSON.stringify(tsFields);
if (
  tsFields.length === 0 ||
  JSON.stringify(scriptFields) !== expected ||
  JSON.stringify(javaFields) !== expected
) {
  console.error("Signed manifest field order differs across TS, Java and publish script");
  console.error("  TS:", tsFields.join(","));
  console.error("  script:", scriptFields.join(","));
  console.error("  Java:", javaFields.join(","));
  process.exit(1);
}


const tsManifestUrl = match(
  ts,
  /OTA_MANIFEST_URL\s*=\s*"([^"]+)"/,
  "TS manifest URL",
);
const javaEndpoint = match(
  java,
  /BUNDLE_ENDPOINT\s*=\s*"([^"]+)"/,
  "Java bundle endpoint",
);
if (tsManifestUrl !== javaEndpoint) {
  console.error("OTA manifest endpoints do not match");
  process.exit(1);
}
const tsBundleBase = match(
  ts,
  /OTA_BUNDLE_URL_BASE\s*=\s*"([^"]+)"/,
  "TS bundle URL base",
);
if (!script.includes(tsBundleBase)) {
  console.error("publish script bundle URL base does not match TS");
  process.exit(1);
}
const tsHost = match(ts, /OTA_BUNDLE_HOST\s*=\s*"([^"]+)"/, "TS bundle host");
if (!java.includes(`ALLOWED_HOST = "${tsHost}"`)) {
  console.error("Java allowed host does not match TS bundle host");
  process.exit(1);
}


const tsSchema = match(ts, /OTA_SCHEMA\s*=\s*(\d+)/, "TS schema");
if (tsSchema !== "1" || !java.includes("schema != 1") || !script.includes("bundleInfo.schema !== 1")) {
  console.error("OTA schema constants do not match");
  process.exit(1);
}
if (
  !webUpdate.includes('"/souzi/android/bundles/"') ||
  !java.includes('"/souzi/android/bundles/"') ||
  !script.includes('"/souzi/android/bundles"')
) {
  console.error("OTA bundle URL path constants do not match");
  process.exit(1);
}

console.log(
  "OTA config copies match:",
  tsKeyId,
  "bridge",
  tsBridge,
  "payload",
  tsFields.join(","),
  "endpoint",
  tsManifestUrl,
);
