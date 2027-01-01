# Souzi 搜字

<p align="center">
  <img src="docs/feature-graphic.png" alt="Souzi — AI English–Chinese dictionary" width="100%">
</p>

An AI-assisted English–Chinese dictionary for web/PWA and Android. Souzi keeps
a lightweight offline word list for completion and spelling suggestions, while
entries are generated on demand by the AI model you configure.

There is no Souzi server, no account, no analytics, and no tracking. Lookup
terms are sent only to the model endpoint you choose; recent words, saved
entries, cached generated entries and suggestions stay on your device.

## Screens

All screenshots are from the mobile layout (390×844).

<table>
  <tr>
    <td><img src="docs/home-mobile.png" alt="Home" width="220"></td>
    <td><img src="docs/suggestions-mobile.png" alt="Word suggestions" width="220"></td>
    <td><img src="docs/lookup-mobile.png" alt="AI lookup entry" width="220"></td>
  </tr>
  <tr>
    <td align="center">Home</td>
    <td align="center">Word suggestions</td>
    <td align="center">AI lookup</td>
  </tr>
  <tr>
    <td><img src="docs/saved-mobile.png" alt="Saved words" width="220"></td>
    <td><img src="docs/settings-mobile.png" alt="AI settings" width="220"></td>
    <td><img src="docs/about-mobile.png" alt="About" width="220"></td>
  </tr>
  <tr>
    <td align="center">Saved words</td>
    <td align="center">AI settings</td>
    <td align="center">About</td>
  </tr>
</table>

## What works

- English and Chinese lookup through your configured AI model and compatible chat-completions endpoint, including examples, collocations, phrases, related words and parts of speech.
- Offline autosuggest for English words and Chinese terms, with prefix completion and spelling fixes (`serendipity`, `犹豫`, etc.).
- Recent words and saved entries, stored locally and reusable without regenerating; cached generated entries remain readable offline.
- Text-to-speech for headwords, glosses and example sentences through the native Android bridge (GrapheneOS and stock Android supported, with per-language engine fallback).
- Interface in English, Simplified Chinese and Traditional Chinese. Follows the system language or can be changed in Settings.
- Keyboard and screen-reader support: route focus management, labelled live regions, language-tagged content, native dialog focus trapping and Android font scaling.
- Installable PWA with an offline app shell.
- Dark/light/system theme and text-size scaling.
- Android over-the-air web-asset updates signed with ECDSA P-256; native changes still require a new APK release. F-Droid installs skip the updater.

## Run it

```bash
pnpm install
pnpm dev
```

Open the local URL. In **Settings → AI dictionary**, enter your own compatible
endpoint URL, model name and API key to generate entries. Changes save
automatically on this device. No provider is bundled or recommended. The app
works without an endpoint for browsing suggestions, recent words and cached
entries.

To test the production PWA:

```bash
pnpm build
pnpm preview
```

## Android app (Capacitor)

The Android app is a Capacitor shell around the same web build, with native
speech, streaming LLM requests and the OTA updater.

Build inside Podman (no SDK/JDK on the host):

```bash
./podman-build.sh build-image   # first time only
./podman-build.sh build-apk
./podman-build.sh build-release
```

`podman-build.sh` builds the web assets, runs `cap sync`, and runs Gradle in
the container built from `Dockerfile.android`. Build output is owned by you,
and `android/local.properties` is left untouched.

To build directly against a local Android SDK, install JDK 21, Android SDK
platform `android-37.0`, and build-tools 37.0.0, then:

```bash
pnpm install
pnpm build
pnpm exec cap sync android
cd android
./gradlew assembleDebug
```

SDK 37 is versioned by minor release, so the platform package is
`platforms;android-37.0`. Build-tools 37.0.0 is pinned in
`android/build.gradle` because AGP 9 otherwise defaults to 36.0.0.

The debug APK is written to:

```text
android/app/build/outputs/apk/debug/app-debug.apk
```

`android/local.properties` should point at your Android SDK. The package ID is
`com.amoshydra.souzi`.

## Suggestions data

The offline suggestion index is generated from ECDICT (MIT) and the HSK 3.0
word list (MIT). It contains words, inflected forms and Chinese terms only — no
definitions or entry IDs. Regenerate it with:

```bash
pnpm run data:suggestions -- /path/to/ecdict.csv
# or from an existing ECDICT core payload:
pnpm run data:suggestions -- /path/to/ecdict-core.json.gz
```

The app downloads no offline dictionary packs. AI requests require the model
endpoint and API key configured in Settings; plain HTTP is allowed only for
private network addresses when explicitly enabled.

## Localisation

The interface is available in English, Simplified Chinese and Traditional
Chinese. Catalogs live in `src/i18n/locales/`; the English catalog is the typed
source of truth. `pnpm test` checks catalog parity, interpolation placeholders
and plural forms. See [`docs/i18n.md`](docs/i18n.md) for conventions.

The app follows the system language by default. Users can change it in
Settings. Locale catalogs and secondary views are code-split; English stays in
the main chunk as the fallback.

## Architecture

```
src/
  components/       UI views (SearchPage, LookupView, SavedView, Settings…)
  i18n/             typed en / zh-Hans / zh-Hant catalogs, locale detection, errors
  lib/
    ai-provider.ts  provider config, requests, prompts and validation
    ai-entry-service.ts caching, generation phases and reused examples
    suggestions.ts  offline prefix and spelling suggestions
    lemma.ts        English suffix/lemma candidates
    speech*.ts      Web Speech and native Android TTS bridge
    web-update.ts   OTA state wrapper
    db.ts           IndexedDB schema and local data helpers
    navigation.ts   hash routes and tab stacks
public/data/
  suggestions.json  compact offline suggestion index (ECDICT + HSK 3.0)
scripts/
  build-suggestions.mjs  regenerate suggestions.json
  publish-web-bundle.mjs sign and publish OTA web bundles
```

## Tests

```bash
pnpm test
pnpm test:e2e
```

Unit tests cover AI provider validation, suggestion helpers, navigation, OTA
config and wrapper behavior, and locale catalog parity. Playwright tests cover
boot, autosuggest, AI lookup with a mocked provider, saved words, recent-word
removal, language switching, model loading/selection, manual model fallback and
render-error recovery.

## Data licenses

- **ECDICT**: MIT, [skywind3000/ECDICT](https://github.com/skywind3000/ECDICT). Used for the English suggestion word list and forms.
- **HSK 3.0 word list**: MIT, [ivankra/hsk30](https://github.com/ivankra/hsk30). Used for Chinese term suggestions.
- **App code**: Apache-2.0. See `LICENSE` and `THIRD_PARTY_LICENSES.md`.

## Deployment

Any static host works. Use a stable origin so IndexedDB/localStorage data
survives deployments. If you deploy under a subpath, set Vite's `base` and
update the manifest `start_url`/`scope` and icon paths; the default config
assumes the domain root.

### GitHub repo setup (amoshydra/souzi)

1. **Pages**: Settings → Pages → Build and deployment → Source **Deploy from a branch**, branch `gh-pages`, folder `/ (root)`. The `deploy.yml` workflow pushes the web app there (`https://amoshydra.github.io/souzi/`) and publishes signed OTA web bundles on pushes to `main`.
2. **Actions**: Settings → Actions → General → Workflow permissions: **Read and write permissions** (needed to publish the `gh-pages` branch, create releases and push OTA bundles).
3. **Release signing**: run `scripts/generate-android-signing.sh` once, then add the four printed repository secrets (`KEYSTORE_BASE64`, `KEYSTORE_STORE_PASSWORD`, `KEYSTORE_KEY_ALIAS`, `KEYSTORE_KEY_PASSWORD`). Back up the generated keystore; losing it permanently blocks app updates.
4. **OTA signing**: add `OTA_SIGNING_KEY` as the base64 of the ECDSA P-256 private key. See [`docs/ota-updates.md`](docs/ota-updates.md) for key rotation and OTA behavior.
5. **Releases**: push a tag `app-vX.Y.Z` to build the signed APK and attach it to a GitHub **pre-release** as an alpha build (`<version>-alpha`); Obtainium skips pre-releases by default. See [`docs/ota-updates.md`](docs/ota-updates.md) for OTA behavior.
6. **Obtainium**: point it at `https://github.com/amoshydra/souzi` (release APK assets match `souzi-*`), or add the repo URL directly. App releases are alpha pre-releases; enable **Include prereleases** in Obtainium to opt into them.

## Roadmap

- Offline cached-entry browsing improvements.
- Stroke-order data.
- Handwriting and OCR.
- Flashcards / Anki export.
