# Web bundle updates (Android)

The Android shell can update its web assets from GitHub Pages without a new
APK. Native code (plugins, permissions, Java) still needs a normal APK release.

## How it works

- Only `main` publishes OTA bundles and deploys Pages (pushes and manual
  dispatches on `main`). Tag runs only build the APK; `workflow_dispatch` on
  another ref does not touch Pages.
- Push to `main` builds two things:
  - the GitHub Pages site (`VITE_BASE_PATH=/souzi/`)
  - an Android web bundle (`VITE_BASE_PATH=/`) packed as a zip
- `scripts/publish-web-bundle.mjs` zips `dist`, hashes it, builds
  `latest.json` and signs it with ECDSA P-256. It refuses to publish unless
  the signing key matches the public key pinned in the app.
- Bundle ids are `web-<run>-<short sha>` so each run has an immutable URL.
  Releases are ordered by a signed `buildNumber` (the CI run number, baked
  into both published bundles and APK baselines), not wall-clock timestamps,
  so skewed commit dates cannot stall updates and a fresh APK baseline never
  downloads an older bundle. The static Pages build emits no bundle
  descriptor.
- `deploy-pages` publishes:

  ```
  https://amoshydra.github.io/souzi/android/latest.json
  https://amoshydra.github.io/souzi/android/bundles/<bundleId>.zip
  ```

- The app checks `latest.json` at launch (throttled to 12 h), verifies the
  manifest signature, downloads the zip, verifies its size and SHA-256, unzips
  it to `noBackupFilesDir/web-bundles/<bundleId>/`, and points Capacitor's local server
  at it.

The origin stays `https://localhost`, so IndexedDB, localStorage, Preferences
and SecureStorage survive updates. Capacitor's own resume path is used
(`CapWebViewSettings/serverBasePath`), which also resets to the APK baseline
when a new APK is installed.

## Native side

- `WebBundlePlugin.java`: `getState`, `stage`, `activate`, `markHealthy`,
  `reset`, `clearFailed`, `getNetworkStatus`.
- `stage` verifies the ECDSA P-256 manifest signature in Java and enforces
  schema, build number, bridge/app compatibility, `dbVersion`, bundle-id
  format, required fields, the Pages bundle URL shape and the failed-id
  blocklist; `activate` re-validates the staged bundle manifest including
  `minNativeVersionCode`, and `stageBundle` checks every signed metadata field
  against the zip's embedded `web-bundle.json`. The web layer repeats the
  checks for clear UI status and a downgrade guard; an older blocklisted
  manifest reports up-to-date instead of rolled-back.
- Downloads and unzipping happen outside the bundle lock; only the short
  target swap and state updates are serialized, so reset/activate never wait
  on network I/O. Redirects are followed manually with host/port/path
  validation at each hop (max 5), and worker results are marshalled back to the
  UI thread. Only one stage can run at a time; stale staging directories are
  removed on boot and before a new stage.
- `markWebBundleHealthy()` fires after a 2 s error-free window following shell
  mount, so early runtime errors still allow rollback while slow or failed
  dictionary initialization does not cause a false rollback. If initialization
  fails the app falls back to the setup screen.
- An unusable active bundle discovered at boot is added to `failedIds` before
  falling back, so a deterministically bad bundle is not downloaded every
  launch. Obsolete bundle directories and stale staging/temp files are pruned
  at boot on a background thread; pruning never deletes a staging directory
  while a stage is in flight.
- Extraction caps entry count (5,000) and bytes, fsyncs files, and records
  only validated manifests. `reset()` increments a state epoch so an in-flight
  download cannot rename or activate after the user returned to built-in
  assets; JS also cancels its in-flight check.
- `markHealthy()` only clears the pending flag when Capacitor's current server
  path is the active bundle, so an old page cannot mark a not-yet-booted
  staged bundle healthy.
- If the core dictionary exists in the active bundle it is hard-linked into
  the new stage (shared inode) and only copied from APK assets when there is
  no usable active bundle.
- The zip excludes only the core dictionary file (`data/ecdict-core.json.gz`
  or `.json`). On install the plugin copies the core dictionary from the
  active bundle or from the APK asset (`public/data/ecdict-core.json`; Android
  decompresses `.gz` assets and strips the suffix) into the staged bundle.
  Other `data/` files ship over the air; changes to the core dictionary itself
  still need an APK release.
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
- A bundle gets two boot attempts before rollback (a reload activation counts
  as the first), so a quick process kill during the health window does not
  permanently blocklist a healthy bundle.
- Auto-check applies the 12 h throttle before the native connectivity call,
  ignores future timestamps from clock changes, and backs off 15 minutes after
  transient errors; manifest responses are capped at 64 KB. A signing failure
  in CI warns and deploys the site without an OTA update instead of failing
  the Pages deployment.
- Manifest compatibility is evaluated only for newer bundles, so a newer APK
  never reports an older `latest.json` as "needs a newer app".
- Paths read from state prefs are checked to be inside `web-bundles` before
  they are read or deleted; an APK update clears old bundle directories while
  keeping the failed-id blocklist.
- The Pages deploy keeps the bundle referenced by `latest.json` plus four
  previous bundles using an explicit `android/index.json` publish-order list;
  it no longer relies on filename sorting or restored file mtimes.
- Manifest fetches time out after 15 s; downloads time out after 120 s and
  retry on the next check.
- Fixed: unpublishable configuration now fails at build time.
- `MainActivity.prepareWebBundle()` runs before Capacitor loads the WebView:
  it resets state after an APK update and deletes old bundle directories, and
  rolls back a staged bundle that failed to call `markHealthy` after two boot
  attempts (moving it to `failedIds`, which the JS check respects).
  Boot-critical state transitions use synchronous `commit()` so a process
  crash cannot lose the attempt counter.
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
  and Wi-Fi-only downloads (auto is throttled to 12 h, checks connectivity
  through the native plugin, treats metered Wi-Fi as not allowed, and only
  suppresses retries after `up-to-date`/`ready`), lets the user check now,
  restart to apply a staged bundle, or return to the built-in version.
- F-Droid installs (including F-Droid Basic) are detected by installer
  package and skip the updater entirely; F-Droid handles their updates.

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
secret and publishing. `pnpm check:ota` (also run in CI) fails if the key,
key id, bridge version, endpoints/hosts or signed payload field order drift
between TS, Java, and the publish script. Old APKs keep trusting the old key
until they are updated.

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

## Resilience notes

- Health marking happens only after initialization succeeds (`ready`) and a
  2 second error-free window. Initialization failures or hangs leave the
  pending bundle eligible for rollback and fall back to the setup screen.
- `reset()` disconnects the active HTTP request, cancels the stage worker and
  releases the staging flag. Workers check the reset epoch and cancellation
  flag while reading and before swapping. Native `stage`/`activate` enforce
  the build-number downgrade guard.
- The core dictionary is hard-linked from a usable active bundle when
  possible; extracted files and copied assets are fsynced.
- Boot cleanup removes stale staging directories and temp zip files on a
  background thread.
- Auto-check applies the 12 hour throttle before the connectivity probe,
  ignores future timestamps from clock changes, and applies a 15 minute
  backoff after errors, rollbacks or app-update-required results; reset clears
  it. Manifest responses are streamed with a 64 KB cap.
- A CI signing failure warns and deploys the site without an OTA update. The
  deploy refuses to publish a bundle whose build number is lower than the
  already published `latest.json`.
