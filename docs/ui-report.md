# Souzi UI: before and after

Date: 2026-12-12 · Viewport: 390×844

- **Before:** commit `c2d038b` (the app as it was before this round of work).
- **After:** the current working tree, including the bandwidth-aware onboarding and the structured English meanings.
- Full-page captures hide the fixed mobile nav so the content is readable. The nav itself did not change.
- Chinese entry pages, Saved, theme, and navigation are unchanged; this report focuses on the screens that moved.

## 1. First run: optional usage packs

The setup screen now offers example sentences and related words, with sizes, a Wi-Fi-only toggle, and a “Wait for Wi-Fi” path. Nothing downloads on a constrained connection.

| Before | After |
| --- | --- |
| ![](ui-report/before/setup.png) | ![](ui-report/after/setup.png) |

What changed:

- New **Optional extras** card: Example sentences (1.8 MB · 46,000 sentences) and Related words (0.5 MB).
- The install buttons are gated by the connection policy; on mobile data or Data Saver they record a deferral instead of starting a transfer.
- New **Download extras on Wi-Fi only** toggle, on by default.
- The user can skip; the deferred packs come back later.

## 2. Home: a deferred download is remembered

Seeded state: two packs deferred while Data Saver is on.

| Before | After |
| --- | --- |
| ![](ui-report/before/home-pending.png) | ![](ui-report/after/home-pending.png) |

What changed:

- A **Finish setup** card appears when packs are saved for later.
- It lists the packs and sizes, explains why the download did not start, and offers **Open Packs**.
- The card is derived from persisted state, so it survives a restart. It is not a one-time setup screen.

## 3. Packs: resume, and download settings

| Before | After |
| --- | --- |
| ![](ui-report/before/downloads.png) | ![](ui-report/after/downloads.png) |

What changed:

- **Saved for later** section pinned at the top with **Resume download** and **Don’t ask again**.
- **Download settings**: Wi-Fi-only (on by default) and automatic downloads on Wi-Fi (off by default).
- Content-pack buttons say **Wait for Wi-Fi** while the connection is constrained.
- Deferred rows explain the reason: Data Saver, mobile data, offline, unknown, or quota.

## 4. Search results: a POS and a short gloss

| Before | After |
| --- | --- |
| ![](ui-report/before/search-run.png) | ![](ui-report/after/search-run.png) |

What changed:

- Each English result now shows a part-of-speech pill (`Noun`, `Verb`, …) and the first three glosses, with `+N` for the rest.
- The old card joined the first two raw translation lines, which could end mid-word and mix parts of speech.
- The word, phonetic, and result order are unchanged.

### Reverse lookup

A Chinese query now searches the English side by meaning as well. With the Chinese dictionary not installed, `银行` used to be a dead end; now it surfaces `bank`, `banks`, and `lombard`.

| Before | After |
| --- | --- |
| ![](ui-report/before/search-zh.png) | ![](ui-report/after/search-zh.png) |

- The bundled English core now indexes Chinese glosses at install time.
- Chinese results stay first when the Chinese dictionary is installed; English-by-meaning results follow.
- English word, phonetic, and POS labels are reused from the normal result card.

## 5. `run`: from a wall to groups

Default state, before and after:

| Before | After |
| --- | --- |
| ![](ui-report/before/run.png) | ![](ui-report/after/run.png) |

What changed:

- Six numbered translation lines become **Noun**, **Verb**, **Adjective**, and **Specialist · Computing**.
- The comma-separated source clusters stay intact; they are not turned into 31 numbered “senses”.
- The largest group opens by default: for `run` that is **Verb**, not Noun.
- `vi.` and `vt.` are combined under **Verb**; the transitivity is kept inside the group.
- The inflection note “run的过去式和过去分词” is no longer a meaning.
- **Computing** is separated from general meanings.
- English definitions move to their own panel and stay visible by default: for readers who look up an English word to understand how it is used, the definitions are the main signal, not something to hide. They are labelled as potentially different senses.
- Example targets are highlighted.

After also expanding Noun:

![run expanded](ui-report/after/run-expanded.png)

Visible in the expanded state:

- **Verb · 18 meanings** with `intransitive` and `transitive` clusters is the default open group.
- **Show 4 more** inside a cluster rather than dumping every gloss at once.
- The English-definition panel with a single **Noun** chip and the note that definitions may cover different senses. It is always open.
- Default page height at 390 px is **2,287 px** after vs **1,843 px** before. That increase is the always-open English-definitions panel, the default Verb group, and the level line. Opening Noun too makes it 2,374 px.

## 6. `bank`: the specialist sense is separated

| Before | After |
| --- | --- |
| ![](ui-report/before/bank.png) | ![](ui-report/after/bank.png) |

What changed:

- `银行, 堤, 岸` stays as the general noun meaning.
- `[医] 库` becomes **Specialist · Medicine · 1 meaning** instead of a second numbered meaning.
- The four English definitions stay visible. They are all river-bank senses, so keeping them in their own panel avoids implying that “bank = 银行” is one of them.

## 7. `abode`: form note and clean Forms

| Before | After |
| --- | --- |
| ![](ui-report/before/abode.png) | ![](ui-report/after/abode.png) |

What changed:

- “abide的过去式和过去分词” no longer appears as a meaning.
- It becomes **Form of abide**, with a link to the base word.
- Forms no longer show junk codes (`pd`, `abide`); only `abodes` remains.
- The four English definitions stay visible.

## 8. `a bit`: a phrase stays flat

| Before | After |
| --- | --- |
| ![](ui-report/before/a-bit.png) | ![](ui-report/after/a-bit.png) |

What changed:

- No invented part of speech; the phrase renders as one flat meaning.
- The source gloss is normalised from `一点儿；有一点儿` to `一点儿, 有一点儿` for readability.
- No empty groups or empty panels.

## 9. Learner signals

| Before | After |
| --- | --- |
| ![](ui-report/before/bank.png) | ![](ui-report/after/bank.png) |

A small line under the header now answers “when is this word worth learning?” without chips or jargon:

- **Frequency:** `Top 500`, `Top 1,000`, … from the best available corpus rank.
- **Exam list:** the earliest relevant list only, so `bank` shows `Middle-school exam` rather than every cumulative tag.
- **Learner dictionaries:** `Oxford 3000` and `Collins 5★` when the data supports them.
- **Chinese entries** show `HSK 2` and a frequency bucket when the imported CC-CEDICT entry has a real rank.

The line is muted and wraps naturally; it is not a row of badges.

## 10. Settings: pending packs are visible

| Before | After |
| --- | --- |
| ![](ui-report/before/settings.png) | ![](ui-report/after/settings.png) |

The Packs card now says how many extras are saved for later and links to Packs.

## What did not change

- Chinese→English entry pages and the character breakdown.
- Saved words, search history, theme, navigation, and the Android download manager.
- The large-type, high-contrast visual language.
- The app still has no accounts, server, tracking, or runtime LLM calls.

## Verification

- `pnpm test`: 96 passed.
- `pnpm exec playwright test`: 9 passed (including 390/320 px layout checks).
- `pnpm build`: success.
- One-off parser audit over all 30,000 bundled English entries: 0 empty groups; modes 52.5% plain, 42.4% grouped, 5.1% accordion.

## Known limits of this round

- The accordion opens the largest non-specialist group. For `run` that is Verb; this is a data-driven default, not a claim about which meaning is most common.
- P1 has not shipped: example-pack v3, script tagging, target offsets in the pack, and top-50 presentation overrides.
- P2 has not shipped: WordNet sense IDs, OMW/Chinese WordNet alignment, and full-pack parity.
- Collocations, register notes, and confusable-word notes are separate future work.
