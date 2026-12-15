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

console.log("OTA config copies match:", tsKeyId, "bridge", tsBridge);
