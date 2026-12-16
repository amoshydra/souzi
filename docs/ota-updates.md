# Web bundle updates (Android)

The Android shell can update its web assets from GitHub Pages without a new
APK. Native code (plugins, permissions, Java) still needs a normal APK release.

## How it works

- Only `main` publishes OTA bundles and deploys Pages (pushes and manual
  dispatches on `main`). Tag runs build and test the web assets then build the
  APK, but skip Pages deploy and OTA publishing; `workflow_dispatch` on another
  ref does not touch Pages.
- Push to `main` builds two things:
  - the GitHub Pages site (`VITE_BASE_PATH=/souzi/`)
  - an Android web bundle (`VITE_BASE_PATH=/`) packed as a zip
- `scripts/publish-web-bundle.mjs` zips `dist`, checks the client size caps,
  hashes it, builds `latest.json` and signs it with ECDSA P-256. It refuses to
  publish unless the signing key matches the public key pinned in the app.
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

- `WebUpdater.java` is the single owner of the updater: boot preparation and
  rollback, prefs state, manifest fetch and validation, ECDSA signature
  verification, compatibility decision, download/unzip/staging, activation,
  health marking, restart, reset, throttling and pruning.
- `MainActivity` only calls `WebUpdater.get(this).prepare(savedInstanceState)`
  before Capacitor loads the WebView. Process-level preparation (new binary /
  baseline change reset, pruning) runs once per process; boot attempts are
  counted on process start and on every fresh Activity launch that will serve
  the pending path, while in-process Activity recreation
  (`savedInstanceState != null`) skips counting. F-Droid installs clear OTA
  state and always serve the APK baseline.
- `getState` reports `runningId`, derived by comparing Capacitor's current
  server base path with the active/previous bundle paths, so Settings knows
  which bundle is actually being served before and after Restart. Restart
  never decreases `pendingAttempts` and is a no-op when the pending bundle is
  already being served.
- `WebBundlePlugin.java` is a thin bridge exposing `getState`, `check`,
  `autoCheck`, `markHealthy`, `restart` and `reset`.
- `check`/`autoCheck` fetch `latest.json` over `HttpsURLConnection` (15 s
  connect / 30 s read timeout, 64 KB cap, redirects validated), verify the
  ECDSA P-256 signature
  and enforce schema, build number, bridge/app compatibility, `dbVersion`,
  bundle-id format, required fields, bundle URL shape and the failed-id
  blocklist before staging. A manifest that is newer and compatible is
  downloaded, size and SHA-256 checked, unzipped (5,000 entries / 60 MB cap,
  paths validated, files fsynced), checked against the zip's embedded
  `web-bundle.json`, then atomically renamed into place and recorded as
  pending. Capacitor's persisted server path switches only on Restart or the
  next process boot, so same-process Activity recreation never silently serves
  a staged bundle.
- One operation runs at a time (`currentOp`). Network I/O and unzipping happen
  outside the state lock; only the target swap and state updates are
  serialized. `reset()` cancels the current op, disconnects its request and
  clears state; the cancelled worker checks its token through manifest fetch,
  download, unzip and core-dictionary copy and deletes its own staging files.
  A new operation is rejected as busy until the cancelled worker exits.
- Redirects are followed manually with host/port/path validation at each hop
  (max 5 for bundles, 3 for manifests). Results are marshalled back to the UI
  thread.
- Auto-check applies the 12 h throttle and 15 min error/rollback backoff in
  native prefs before any network call, skips metered/Wi-Fi-only mismatches
  through `ConnectivityManager`, and clears the throttle on rollback or reset.
  `needs-app-update` uses the normal 12 h throttle; rollback or reset clears
  the throttle. A manifest compatibility check only runs for newer bundles, so
  a newer APK never reports an older `latest.json` as "needs a newer app".
- An unusable active bundle discovered at boot is added to `failedIds` before
  falling back, so a deterministically bad bundle is not downloaded every
  launch. Obsolete bundle dirs and stale staging/temp files are pruned at boot
  on a background thread; a stage worker waits for boot pruning before touching
  bundle directories.
- If the core dictionary exists in the active bundle it is hard-linked into
  the new stage (shared inode) and only copied from APK assets when there is no
  usable active bundle. The zip excludes only the core dictionary file
  (`data/ecdict-core.json.gz` or `.json`); Android asset packaging decompresses
  `.gz` and strips the suffix, so release APKs ship
  `assets/public/data/ecdict-core.json`. Other `data/` files ship over the air;
  changes to the core dictionary itself still need an APK release.
- `dbVersion` must equal the APK baseline's `DB_VERSION`. OTA bundles cannot
  raise the IndexedDB schema, so rolling back or resetting can never hit
  `VersionError`. Schema changes ship with a new APK.
- A bundle gets two boot attempts before rollback (a reload activation counts
  as the first), so a quick process kill during the health window does not
  permanently blocklist a healthy bundle. Boot-critical state transitions use
  synchronous `commit()` so a process crash cannot lose the attempt counter.
  Bundles keep one previous copy for rollback; older copies are pruned after a
  healthy boot.
- `markHealthy` only clears the pending flag when Capacitor's current server
  path is the active bundle, so an old page cannot mark a not-yet-booted
  staged bundle healthy.
- Bundles live in `noBackupFilesDir`; paths read from state prefs are checked
  to be inside `web-bundles` before they are read or deleted. An APK update
  clears old bundle directories and temp zips while keeping the failed-id
  blocklist.
- Reset blocklists both the active bundle id and any in-flight download target
  bundle id, so the same build is not immediately reinstalled; a newer
  manifest id resumes updates. It also clears the auto-check throttle.
- The Pages deploy keeps the bundle referenced by `latest.json` plus four
  previous bundles using embedded `buildNumber`/run-number order (with
  `android/index.json` written for reference); stale, unindexed or
  unorderable entries do not consume or lose retention slots (unorderable
  bundles are dropped with a warning). A signing
  failure in CI warns and deploys the site without an OTA update instead of
  failing the Pages deployment. Deploy refuses to publish a bundle that is
  not newer than the already published `latest.json`, and records a
  `.site-build.json` build number on `gh-pages`; workflow concurrency is
  serialized per ref with a multi-run queue (`queue: max`) so an older re-run
  cannot cancel a newer deploy or waiting run and overwrite the newer Pages
  site.

## Web side

- `src/lib/web-update.ts` is a thin UI/plugin wrapper: state lookup, manual
  and automatic checks sharing one in-flight operation (auto/Wi-Fi-only
  preferences live in localStorage), healthy mark with one retry, restart and
  reset. Native results and state snapshots are shape-validated before use.
- `src/lib/ota-config.ts` holds only `OTA_SCHEMA` and `OTA_BRIDGE_VERSION` for
  the Vite bundle descriptor.
- `src/App.tsx`: after initialization succeeds it waits for a 2 s error-free
  window (bounded to three windows under recurring errors), awaits
  `markWebBundleHealthy()`, and only starts the background auto-check when
  health was confirmed. Core-dictionary install failure is surfaced in the UI
  but is non-fatal (the data ships in the APK, not the bundle).
- Settings → App updates: shows app/interface versions, toggles auto-update
  and Wi-Fi-only downloads, lets the user check now, restart to apply a staged
  bundle, or return to the built-in version.
- F-Droid installs (official F-Droid and F-Droid Basic packages) skip the
  updater entirely; F-Droid handles their updates. Forks and sideloaded builds
  are treated as normal installs.

## Signing key

The manifest public key lives in `WebUpdater.java`
(`OTA_PUBLIC_KEY_SPKI_B64`, key id `ota-1`) and in
`scripts/publish-web-bundle.mjs` for signing self-checks. The private key is
**not** in the repository.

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

To rotate: generate a new P-256 pair, update the same values in both places:
- `WebUpdater.java` (`OTA_PUBLIC_KEY_SPKI_B64`, `OTA_KEY_ID`)
- `scripts/publish-web-bundle.mjs` (`PINNED_PUBLIC_KEY_SPKI_B64`, `OTA_KEY_ID`)

Then ship an APK with the new public key before updating the `OTA_SIGNING_KEY`
secret and publishing. `pnpm check:ota` (also run in CI) fails if the key, key
id, bridge version, endpoints/hosts or signed payload field order drift
between TS, Java, and the publish script. Old APKs keep trusting the old key
until they are updated.

## Limits

- Only web assets update this way. Adding or changing a native plugin, a
  permission, or `minBridge` requires an APK release (tag `app-v*`).
- Signature, host allowlist, size, SHA-256 and zip paths are checked in
  native code; the web layer never fetches or verifies manifests.
- Play policy restricts downloading executable code; this mechanism ships
  interpreted web assets only.
- Background downloads run while the app is open. Moving staging to
  WorkManager (so a download can finish after the Activity dies) is the next
  step if needed.
