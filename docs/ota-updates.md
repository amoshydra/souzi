# Web bundle updates (Android)

The Android shell can update its web assets from GitHub Pages without a new
APK. Native code (plugins, permissions, Java) still needs a normal APK release.

## How it works

- Only pushes to `main` publish OTA bundles and deploy Pages. Tag runs only
  build the APK; `workflow_dispatch` on another ref does not touch Pages.
- Push to `main` builds two things:
  - the GitHub Pages site (`VITE_BASE_PATH=/souzi/`)
  - an Android web bundle (`VITE_BASE_PATH=/`) packed as a zip
- `scripts/publish-web-bundle.mjs` zips `dist`, hashes it, builds
  `latest.json` and signs it with ECDSA P-256. It refuses to publish unless
  the signing key matches the public key pinned in the app.
- Bundle ids are `web-<short sha>`; `builtAt` is the commit timestamp, so a tag
  APK built later still matches its manifest and older commits cannot look
  newer.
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
  `reset`, `clearFailed`, `getNetworkStatus`.
- `stage` verifies the ECDSA P-256 manifest signature in Java and enforces
  schema, bridge/app compatibility, `dbVersion`, bundle-id format and the
  failed-id blocklist; `activate` re-validates the staged bundle manifest.
  The web layer repeats the checks for clear UI status and downgrade guard.
- The zip excludes only `data/ecdict-core.json.gz` (the 2.9 MB core
  dictionary). On install the plugin copies that one file from the active
  bundle or the APK assets into the staged bundle, keeping updates around
  705 KB instead of 3.6 MB. Other `data/` files ship over the air; changes to
  the core dictionary itself still need an APK release.
- `dbVersion` must equal the APK baseline's `DB_VERSION`. OTA bundles cannot
  raise the IndexedDB schema, so rolling back or resetting can never hit
  `VersionError`. Schema changes ship with a new APK.
- State and staging are serialized under one lock, staging directories are
  unique, and a second bundle cannot be activated while one is waiting for a
  healthy boot. Only a healthy active bundle becomes the previous rollback
  target.
- Bundles live in `noBackupFilesDir`; `MainActivity` validates the active and
  previous bundle manifests before serving them and resets when either
  `versionCode` or `versionName` changes (matching Capacitor's own reset).
- Reset blocklists the discarded bundle id, so the same build is not
  immediately reinstalled; a newer manifest id resumes updates.
- A reload activation counts as the first boot attempt, so a broken
  "Restart now" bundle rolls back on the next launch instead of being retried
  twice.
- Manifest compatibility is evaluated only for newer bundles, so a newer APK
  never reports an older `latest.json` as "needs a newer app".
- Paths read from state prefs are checked to be inside `web-bundles` before
  they are read or deleted; an APK update clears old bundle directories while
  keeping the failed-id blocklist.
- The Pages deploy always keeps the bundle referenced by `latest.json` and
  prunes older ones by modification time, not by name.
- The download/unzip is skipped from the auto-check throttle only; failed
  auto-checks retry on the next launch. Manifest fetches time out after 15 s.
- Fixed: unpublishable configuration now fails at build time.
- `MainActivity.prepareWebBundle()` runs before Capacitor loads the WebView:
  it resets state after an APK update, and rolls back a staged bundle that
  failed to call `markHealthy` on its first boot (the next launch reverts and
  moves it to `failedIds`, which the JS check respects).
- Bundles keep one previous copy for rollback; older copies are pruned after a
  healthy boot.

## Web side

- `src/lib/web-update.ts`: manifest validation, signature verification
  (WebCrypto), compatibility checks (`minBridge`, `minNativeVersionCode`),
  staging, pending apply and manual check.
- `src/lib/ota-config.ts`: manifest URL, bundle host, key id and the public key.
- `src/App.tsx`: calls `markWebBundleHealthy()` after boot and auto-checks 2.5 s
  later.
- Settings → App updates: shows app/interface versions, toggles auto-update
  and Wi-Fi-only downloads (auto is throttled to 12 h and checks connectivity
  through the native plugin), lets the user check now, restart to apply a
  staged bundle, or return to the built-in version.
- F-Droid installs are detected by installer package and skip the updater
  entirely; F-Droid handles their updates.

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

To rotate: generate a new P-256 pair, update the same values in all three
places:
- `src/lib/ota-config.ts` (`OTA_PUBLIC_KEY_SPKI_B64`, `OTA_KEY_ID`)
- `WebBundlePlugin.java` (`OTA_PUBLIC_KEY_SPKI_B64`, `OTA_KEY_ID`)
- `scripts/publish-web-bundle.mjs` (`PINNED_PUBLIC_KEY_SPKI_B64`, `OTA_KEY_ID`)

Then ship an APK with the new public key before updating the `OTA_SIGNING_KEY`
secret and publishing. `pnpm check:ota` (also run in CI) fails if the three
copies or the bridge version constants drift. Old APKs keep trusting the old
key until they are updated.

## Limits

- Only web assets update this way. Adding or changing a native plugin, a
  permission, or `minBridge` requires an APK release (tag `app-v*`).
- Signature, host allowlist, size, SHA-256 and zip paths are all checked in
  native code. The web layer verifies the manifest too so it can report a
  clear status before invoking native.
- Play policy restricts downloading executable code; this mechanism ships
  interpreted web assets only.
- Background downloads run while the app is open. Moving staging to
  WorkManager (so a download can finish after the Activity dies) is the next
  step if needed.
