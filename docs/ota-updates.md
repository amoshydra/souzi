# Web bundle updates (Android)

The Android shell can update its web assets from GitHub Pages without a new
APK. Native code (plugins, permissions, Java) still needs a normal APK release.

## How it works

- Push to `main` builds two things:
  - the GitHub Pages site (`VITE_BASE_PATH=/souzi/`)
  - an Android web bundle (`VITE_BASE_PATH=/`) packed as a zip
- `scripts/publish-web-bundle.mjs` zips `dist`, hashes it, builds
  `latest.json` and signs it with ECDSA P-256.
- `deploy-pages` publishes:

  ```
  https://amoshydra.github.io/souzi/android/latest.json
  https://amoshydra.github.io/souzi/android/bundles/<bundleId>.zip
  ```

- The app checks `latest.json` at launch (throttled to 12 h), verifies the
  manifest signature, downloads the zip, verifies its size and SHA-256, unzips
  it to `filesDir/web-bundles/<bundleId>/`, and points Capacitor's local server
  at it.

The origin stays `https://localhost`, so IndexedDB, localStorage, Preferences
and SecureStorage survive updates. Capacitor's own resume path is used
(`CapWebViewSettings/serverBasePath`), which also resets to the APK baseline
when a new APK is installed.

## Native side

- `WebBundlePlugin.java`: `getState`, `stage`, `activate`, `markHealthy`,
  `reset`, `clearFailed`.
- `MainActivity.prepareWebBundle()` runs before Capacitor loads the WebView:
  it resets state after an APK update, and rolls back a staged bundle that
  failed to call `markHealthy` on the previous launch (two failed boots move
  it to `failedIds`, which the JS check respects).
- Bundles keep one previous copy for rollback; older copies are pruned after a
  healthy boot.

## Web side

- `src/lib/web-update.ts`: manifest validation, signature verification
  (WebCrypto), compatibility checks (`minBridge`, `minNativeVersionCode`),
  staging, pending apply and manual check.
- `src/lib/ota-config.ts`: manifest URL, bundle host, key id and the public key.
- `src/App.tsx`: calls `markWebBundleHealthy()` after boot and auto-checks 2.5 s
  later.
- Settings → App updates: shows app/interface versions, lets the user check
  now, restart to apply a staged bundle, or return to the built-in version.

## Signing key

The manifest public key lives in `src/lib/ota-config.ts`
(`OTA_PUBLIC_KEY_SPKI_B64`, key id `ota-1`). The private key is **not** in the
repository.

A key pair was generated on this machine at:

```
~/.config/souzi/ota-signing-key.pem
```

To enable publishing in CI, add its base64 to the repository secret
`OTA_SIGNING_KEY`:

```sh
base64 -w0 ~/.config/souzi/ota-signing-key.pem
```

If the secret is missing, the workflow skips the web bundle publish and keeps
deploying the Pages site.

To rotate: generate a new P-256 pair, update `OTA_PUBLIC_KEY_SPKI_B64` and
`OTA_KEY_ID` in the app, ship an APK with the new public key, then update the
secret and `OTA_KEY_ID` env for the publish script. Old APKs keep trusting the
old key until they are updated.

## Limits

- Only web assets update this way. Adding or changing a native plugin, a
  permission, or `minBridge` requires an APK release (tag `app-v*`).
- The signature is verified in the web layer before calling native `stage`;
  native re-checks host allowlist, size, SHA-256 and zip paths. Moving
  signature verification into the Java plugin is a worthwhile hardening step.
- Play policy restricts downloading executable code; this mechanism ships
  interpreted web assets only. F-Droid builds may want the updater disabled in
  a future flavor.
