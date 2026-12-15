export const OTA_SCHEMA = 1;
export const OTA_BRIDGE_VERSION = 1;
export const OTA_KEY_ID = "ota-1";
export const OTA_BUNDLE_HOST = "amoshydra.github.io";
export const OTA_MANIFEST_URL =
  "https://amoshydra.github.io/souzi/android/latest.json";
export const OTA_BUNDLE_URL_BASE =
  "https://amoshydra.github.io/souzi/android/bundles";

/** ECDSA P-256 SPKI public key (base64) used to verify latest.json. */
export const OTA_PUBLIC_KEY_SPKI_B64 =
  "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEDWrtt+k/LNoPw5XUJbkpnXdR4zk07OC1KvIDAknIgrnSJl1rpCUgSPkBWUOvgXYtKNXDFXrvzLXcw/GCHoNXZg==";

export const OTA_CHECK_INTERVAL_MS = 12 * 60 * 60 * 1000;
