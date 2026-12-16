# Souzi 搜字

<p align="center">
  <img src="docs/feature-graphic.png" alt="Souzi — offline English–Chinese dictionary" width="100%">
</p>

An offline-first English–Chinese dictionary for web/PWA and Android. It bundles a filtered ECDICT core for English→Chinese and imports CC-CEDICT locally for full Chinese→English coverage.

**Souzi does not redistribute CC-CEDICT.** You download the official export from MDBG and import it locally. The file is parsed in a Web Worker and stored in IndexedDB; it never leaves the device. The bundled ECDICT core is MIT licensed.

## Screens

All screenshots are from the mobile layout (390×844).

<table>
  <tr>
    <td><img src="docs/home-mobile.png" alt="Home" width="220"></td>
    <td><img src="docs/english-search.png" alt="English search" width="220"></td>
    <td><img src="docs/english-entry.png" alt="English entry" width="220"></td>
  </tr>
  <tr>
    <td align="center">Home</td>
    <td align="center">English search</td>
    <td align="center">English entry</td>
  </tr>
  <tr>
    <td><img src="docs/settings-mobile.png" alt="Settings" width="220"></td>
    <td><img src="docs/downloads-mobile.png" alt="Downloads" width="220"></td>
    <td><img src="docs/about-mobile.png" alt="About" width="220"></td>
  </tr>
  <tr>
    <td align="center">Settings</td>
    <td align="center">Downloads</td>
    <td align="center">About</td>
  </tr>
</table>

## What works

- English→Chinese from a bundled 30,000-entry ECDICT core, including IPA, Chinese translations, and English definitions. Meanings are grouped by part of speech, with specialist senses separated and English definitions kept in their own panel.
- Chinese→English from a local CC-CEDICT import (`.txt.gz`, `.txt`, or `.zip`).
- Look up by simplified/traditional characters, pinyin (with or without tones), or English.
- Entry pages with pinyin, classifiers, character breakdown, and text-to-speech.
- First-run setup: the bundled English→Chinese core installs automatically. The setup screen stays until the user chooses Continue or Skip, even across app restarts. Download runs inline in setup with progress and an editable Wi-Fi-only option; Continue opens the app while the download finishes. Settings has a dedicated Packs page for progress, retry, pause, and cancel.
- Native CC-CEDICT download manager on Android with progress, pause/resume, retry, cancel, and a Wi-Fi-only option. Active downloads are monitored at app level so setup does not need to stay open; interrupted downloads can be retried.
- Large, high-contrast interface designed for comfortable reading. Typography uses distinct heading, body, and label roles; inputs and buttons use the label style. Layout and type use rem/em units and follow the browser or device text-size setting. Border widths, corner radii, and shadows intentionally use fixed px for crisp hairlines.
- Interface in English, Simplified Chinese, and Traditional Chinese. Follow the system language or choose one in Settings or the first-run setup. The UI language is independent of dictionary content and text-to-speech.
- Keyboard and screen-reader support: visible focus, route focus management, labelled live regions, language-tagged Chinese/English content, native dialog focus trapping, and Android system font scaling.
- Favorites and search history for both directions, stored locally.
- Installable PWA with an offline app shell.
- Dark/light/system theme.
- No Souzi server, no account, no tracking. Online lookup is optional and sends only the word you look up to the model you configure. Public providers must use HTTPS; plain HTTP is limited to private network addresses behind an explicit setting.

## Run it

```bash
pnpm install
pnpm dev
```

Open the local URL. The bundled English→Chinese core installs automatically. The first-run page offers the optional Chinese→English dictionary; you can start using the app without it.

To test the production PWA:

```bash
pnpm build
pnpm preview
```

## Android app (Capacitor)

The Android app is a Capacitor shell around the same web build, with a native
CC-CEDICT download manager.

The supported way to build is Podman, so no SDK or JDK is installed on the host:

```bash
./podman-build.sh build-image   # first time only
./podman-build.sh build-apk
./podman-build.sh build-release
```

`podman-build.sh` builds the web assets, runs `cap sync`, and then runs Gradle
in the container built from `Dockerfile.android`. Build output is owned by you,
and your `android/local.properties` is left untouched.

To build directly against a local Android SDK instead, install JDK 21, Android
SDK platform `android-37.0`, and build-tools 37.0.0, then:

```bash
pnpm install
pnpm build
pnpm exec cap sync android
cd android
./gradlew assembleDebug
```

SDK 37 is versioned by minor release, so the platform package is
`platforms;android-37.0`; `platforms;android-37` does not exist. Build-tools
37.0.0 is pinned in `android/build.gradle` because AGP 9 otherwise defaults every
module to 36.0.0 and tries to download it.

The debug APK is written to:

```text
android/app/build/outputs/apk/debug/app-debug.apk
```

`android/local.properties` should point at your Android SDK. The final package
ID is `com.amoshydra.souzi`. The GitHub Actions workflow
`.github/workflows/android-debug.yml` builds the debug APK on pushes and pull
requests.

On Android, the CC-CEDICT download is handled by the native app rather than a
file picker. It supports progress, pause/resume, retry, cancel, and a Wi-Fi-only
toggle. The web/PWA build keeps the manual download-and-import flow because it
does not have the native download bridge.

## Add the full Chinese dictionary

English→Chinese is already included. This import adds the full Chinese→English side.

On Android, open **Settings**, then **Packs**, and tap **Download** under Chinese dictionary. The
app downloads the official export directly, supports pause/resume and a
Wi-Fi-only mode, and parses the file locally.

On the web/PWA, download the official CC-CEDICT export and import it manually:

1. Download the export:
   <https://www.mdbg.net/chinese/export/cedict/cedict_1_0_ts_utf-8_mdbg.txt.gz>
2. Open **Add dictionary** in the app.
3. Choose the downloaded `.txt.gz`.
4. Wait for parsing and indexing. The app then works offline.

The raw CC-CEDICT file is about 4 MB compressed. With both dictionaries installed, entries and indexes use roughly 40–60 MB in IndexedDB, depending on the browser. The bundled ECDICT core is about 2.8 MB compressed and installs automatically on first launch.

## Why import instead of bundling?

CC-CEDICT is licensed CC BY-SA 4.0. Distributing a modified copy or a derived database triggers share-alike obligations. Local import keeps Souzi free of that redistribution and keeps the data under the user's control.

ECDICT is MIT licensed, so a frequency-filtered core can be bundled directly. The app still shows attribution and links to both licenses.

The ECDICT core is generated with:

```bash
pnpm run data:ecdict -- /path/to/ecdict.csv
```

That script selects exam-tagged / Collins / Oxford words first, then the most frequent remaining words, up to 30,000 entries.

## Localisation

The interface is available in English, Simplified Chinese, and Traditional
Chinese. Catalogs live in `src/i18n/locales/`; the English catalog is the typed
source of truth. `pnpm test` checks catalog parity, interpolation placeholders,
and plural forms. See [`docs/i18n.md`](docs/i18n.md) for the string conventions,
error-code model, and the steps to add another language.

The app follows the system language by default. Users can change it in Settings
or on the first-run setup screen. Dictionary content is not translated: English
entries keep their Chinese definitions and Chinese entries keep their English
definitions, regardless of the interface language.

Locale catalogs and secondary views are code-split. English stays in the main
chunk as the fallback; the active Chinese catalog is fetched before the first
React render, and the other catalog and lazy routes are fetched only when
needed. Vendor code is split into separate cacheable chunks.

## Architecture

```
src/
  components/       UI views
  data/             HSK levels and word-frequency ranks
  i18n/             typed en / zh-Hans / zh-Hant catalogs, locale detection, errors
  lib/
    cedict.ts       CC-CEDICT line parser
    pinyin.ts       numeric pinyin -> tone marks, search normalization
    indexer.ts      simplified/traditional/pinyin/English/character indexes
    search.ts       Chinese query detection, ranking, prefix and lemma search
    english.ts      ECDICT index build and English query search
    english-core.ts lazy-load the bundled ECDICT core
    db.ts           IndexedDB schema and dictionary/user data helpers
    starter.ts      original sample entries
  workers/
    import.worker.ts  decompress, parse, index, and store CC-CEDICT
public/data/
  ecdict-core.json.gz  filtered ECDICT core (MIT)
scripts/
  build-ecdict-core.mjs  regenerate the bundled core
```

Search uses precomputed lookup maps:

- `simp` / `trad`: exact and prefix Chinese headword lookup.
- `pinyin`: toneless pinyin, with `ü` indexed as both `v` and `u`.
- `english`: tokens from Chinese entry glosses, with query-time lemma candidates (`studies` -> `study`, `running` -> `run`).
- `char`: every character in every headword, for "words containing this character".
- ECDICT `words` / `variants`: exact English headwords plus inflected forms from the ECDICT `exchange` field (`went` -> `go`, `paid` -> `pay`).

Entries and indexes live in IndexedDB. The ECDICT core is a static gzip asset installed automatically on first launch, stored in IndexedDB, and cached by the service worker for offline use.

## Tests

```bash
pnpm test
```

Covers pinyin conversion, CC-CEDICT parsing, Chinese and English index building, and search behavior against the starter set and a small ECDICT fixture.

## Data licenses

- **ECDICT**: MIT, [skywind3000/ECDICT](https://github.com/skywind3000/ECDICT). A filtered 30,000-entry core is bundled.
- **CC-CEDICT**: CC BY-SA 4.0, MDBG and contributors. Imported by the user; not bundled.
- **HSK 3.0 word list**: MIT, [ivankra/hsk30](https://github.com/ivankra/hsk30).
- **Word frequency ranks**: MIT, [jieba](https://github.com/fxsjy/jieba).
- **Example sentences**: [Tatoeba](https://tatoeba.org), CC BY 2.0 FR. Optional pack.
- **Related words**: [Princeton WordNet 3.1](https://wordnet.princeton.edu), WordNet License. Optional pack.
- **Traditional-to-simplified conversion**: [OpenCC](https://github.com/BYVoid/OpenCC), Apache-2.0. Used at pack build time only.
- **Starter set**: original sample entries written for Souzi.
- **App code**: Apache-2.0. See `LICENSE` and `THIRD_PARTY_LICENSES.md`.

## Deployment

Any static host works. Cloudflare Pages, Netlify, and GitHub Pages are fine. Use a stable origin so IndexedDB data survives deployments. If you deploy under a subpath (for example a GitHub Pages project site), set Vite's `base` and update the manifest `start_url`/`scope` and icon paths to match; the default config assumes the domain root.

Do not add a server-side proxy that downloads CC-CEDICT on behalf of users. That turns Souzi into a distributor. Keep the import local.

### GitHub repo setup (amoshydra/souzi)

1. **Pages**: Settings → Pages → Build and deployment → Source **Deploy from a branch**, branch `gh-pages`, folder `/ (root)`. The `deploy.yml` workflow pushes the web app there (`https://amoshydra.github.io/souzi/`) and preserves previously published dictionary packs in `ecdict/`.
2. **Actions**: Settings → Actions → General → Workflow permissions: **Read and write permissions** (needed to publish the `gh-pages` branch and create releases). `GITHUB_TOKEN` is the only token used — no other token secret is required for Pages or the dictionary pack.
3. **Release signing**: run `scripts/generate-android-signing.sh` once (it prompts you to choose the keystore password, or set `SOUZI_KEYSTORE_PASSWORD` first to skip the prompt), then add the four printed repository secrets (`KEYSTORE_BASE64`, `KEYSTORE_STORE_PASSWORD`, `KEYSTORE_KEY_ALIAS`, `KEYSTORE_KEY_PASSWORD`). Back up the generated keystore; losing it permanently blocks app updates.
4. **Releases**: push a tag `app-v0.1.1` to build the signed APK and attach it to a GitHub **pre-release** as an alpha build (`<version>-alpha`); Obtainium skips pre-releases by default. Push `dict-v2` or run the `Dictionary pack` workflow to build/publish a new full ECDICT pack (`ecdict-full-v2.sqlite.gz` plus manifest): the pack+manifest are attached to the Release and the manifest is republished on the `dict-manifest` branch so the app can resolve the current pack's URL. Never overwrite an already published pack — always bump `vN`.
5. **Obtainium**: point it at `https://github.com/amoshydra/souzi` (release APK assets match `souzi-*`), or add the repo URL directly. App releases are alpha pre-releases; enable **Include prereleases** in Obtainium to opt into them.

## Roadmap

- Full ECDICT import for power users, plus common phrasal verbs and idioms.
- Full English dictionary support in the PWA (currently Android native SQLite; the web build ships the 30k core).
- Stroke-order data.
- Handwriting and OCR.
- Flashcards / Anki export.
- Optional AI explanations grounded in the imported dictionary.
