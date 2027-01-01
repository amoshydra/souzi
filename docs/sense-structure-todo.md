# Structured senses: findings and TODO

Status: research + design handover. P0 is implemented (2026-12-12) in
`src/lib/english-senses.ts`, `src/components/EnglishSensePanel.tsx`, and the
English entry/result views; P1 and P2 below remain. The measurements were
produced from the repo's bundled data and the published optional packs on
2026-12-12. Throwaway analysis scripts live in `/tmp/souzi-analysis/senses/` and are
not part of the repo.

Scope: English→Chinese entries (`EnglishEntryView`). Chinese entries
(`EntryView`) are out of scope; they use a different source and already have
slash-separated CC-CEDICT definitions.

---

## TL;DR

- **The wall is mostly comma-separated glosses, not too many translation
  lines.** The median entry has 3 glosses; 26.6% have ≥5, 3.4% have ≥10. Only
  19.0% of entries have more than one part of speech.
- **92.3% of entries have POS-prefixed Chinese lines**, so POS grouping is
  cheap and safe. But 73.3% have exactly one POS, so grouping alone does not
  shorten those entries. The wins for the majority are **deduplication, domain
  separation, progressive disclosure, and examples**, not sense numbering.
- **English definitions and Chinese glosses are not aligned.** Only 68.4% of
  entries have the same POS set on both sides; the first POS matches 90.4% of
  the time, but sense order inside a POS is independent. Example: `bank`'s
  Chinese line is “银行, 堤, 岸”, while all four English definitions describe
  river-bank senses. Do **not** nest English definitions under Chinese glosses
  or zip them 1:1.
- **WordNet mapping is technically excellent but does not solve Chinese
  alignment.** 96.8% of English definition lines match a WordNet 3.1 synset by
  exact/head gloss; 85.5% of entries map completely. It gives stable sense IDs
  and dedupe, but no Chinese gloss per sense, and WordNet sense order is not
  usage frequency.
- **Examples are usable but not sense-addressable.** The shipped pack covers
  11,279 English headwords (37.6% of the 30k core), not 19,385: the manifest's
  19,385 is English **plus** Chinese keys. A rule-based POS tagger can classify
  ~70% of examples, but 28% of those disagree with ECDICT's POS set, so only
  show a POS tag when confident. Definition-overlap attachment is viable for
  only ~20% of examples (1.2% with strong overlap). Keep examples in one
  section, highlight the target, and do not pretend they belong to a sense.
- **Recommended P0:** parse POS prefixes at runtime, group Chinese lines by
  POS preserving source order, split domain-tag lines into a “Specialist”
  section, remove duplicate glosses, exclude inflection notes from meanings,
  collapse long groups, keep English definitions in a separate POS-tagged
  panel, and highlight example targets. No new pack.
- **P1:** hand-authored presentation overrides for the worst ~50 words; fix
  the example-pack build bug (bogus `0:`/`1:` exchange forms, ~31 misattributed
  examples); add example POS/offset metadata and script tagging; correct the
  “19,000 words” copy.
- **P2:** WordNet sense-ID pack for dedupe/stable IDs, evaluate OMW/Chinese
  WordNet alignment, full sense overrides for 100–200 words, full-pack support.

---

## 1. Method and data used

| Input | What was used |
| --- | --- |
| Bundled core | `public/data/ecdict-core.json.gz`, 30,000 entries, version 1 |
| Raw ECDICT | `ecdict.csv` from `skywind3000/ECDICT` (66 MB), downloaded 2026-12-12, to measure truncation and raw POS/definition counts |
| Examples | Published `souzi-examples-v2.json.gz` (manifest: 19,385 words / 46,668 examples), plus a fresh rebuild from the current Tatoeba eng–cmn exports to verify the build script |
| WordNet | Princeton WordNet 3.1 `dict/` (117,678 synsets), `index.sense` |
| Chinese script | OpenCC `TSCharacters.txt` (ver. 1.1.9) only to detect Traditional characters in example translations |
| UI baseline | Dev server + Playwright at 390×844; current `run` entry is 1,843 px tall |

Reproduction scripts (throwaway):

```
/tmp/souzi-analysis/senses/analyze_core.py       # first-pass core metrics + samples
/tmp/souzi-analysis/senses/metrics2.py           # refined POS/gloss/domain metrics
/tmp/souzi-analysis/senses/raw_vs_core.py        # core truncation vs raw ECDICT
/tmp/souzi-analysis/senses/wordnet_map.py        # definition → WordNet 3.1 mapping
/tmp/souzi-analysis/senses/tatoeba_stats.py      # rebuild example pack, coverage
/tmp/souzi-analysis/senses/example_quality.py    # target integrity + POS heuristic
/tmp/souzi-analysis/senses/edge_cases.py         # tags, continuations, script mix
/tmp/souzi-analysis/senses/tiers.py              # frequency tiers / pain words
/tmp/souzi-analysis/senses/shot3.mjs             # current 390px entry screenshot
/tmp/souzi-analysis/senses/mock.html             # proposed 390/320 layout mock
```

Confidence:

- **Measured:** all counts in §2 and §4, except the POS tagger's semantic
  accuracy.
- **Validated by mock:** 390 px and 320 px layout, no horizontal overflow.
- **Not validated:** POS tagger accuracy against a human gold set; OMW/Chinese
  WordNet coverage/licence; the 770k full pack; actual user lookups (no
  telemetry); Chinese entry UI.

---

## 2. What the data actually looks like

### 2.1 Core shape

- 30,000 entries; 47,243 translation lines; 50,364 definition lines.
- `pos` is empty for **all 30,000** entries. The useful POS signal is the
  prefix inside each translation line, not the `pos` field.
- Translation lines: **36,473 (77.2%)** start with a POS prefix, **9,210
  (19.5%)** start with a domain tag such as `[计]`, and **1,560 (3.3%)** are
  plain (form notes, names, phrases, or bare Chinese).
- Definition lines: **49,898 (99.1%)** carry a WordNet-style POS prefix
  (`n.`, `v.`, `a.`, `s.`, `r.`, sometimes without a dot).
- 3,235 entries (10.8%) have **no English definitions** at all.
- 2,299 entries (7.7%) have **no POS-prefixed translation line**.
- 58 lines use rare prefixes outside the main list: `pl.` 27, `na.` 14,
  `vbl.` 4, `pref.` 3, `un.` 3, `phr.` 2, `quant.` 1, `comb.` 1. Map `pl.`
  to noun and `vbl.` to verb; treat the rest as `other`/unclassified rather
  than guessing.
- 1,394 entries (4.6%) have plain Chinese lines with no POS and no domain tag
  (e.g. `a bit`, proper names).
- 1,055 entries (3.5%) are multi-word phrases; 385 contain a hyphen.

### 2.2 POS coverage

| Measure | Count | Share |
| --- | ---: | ---: |
| Entries with ≥1 POS-prefixed translation line | 27,701 | 92.3% |
| Exactly 1 distinct POS | 21,989 | 73.3% |
| ≥2 distinct POS | 5,712 | 19.0% |
| 3 POS | 582 | 1.9% |
| 4 POS | 77 | 0.3% |
| 5 POS | 5 | 0.0% |
| No POS | 2,299 | 7.7% |

Translation POS line counts: noun 18,079; verb 8,454; adjective 7,690; adverb
1,552; abbreviation 284; preposition 101; interjection 99; pronoun 84; numeral
65; conjunction 48; auxiliary 14; article 3.

Definition POS line counts: noun 23,223; adjective 7,755; verb 6,533; adverb
1,460.

**Chinese vs English POS agreement:**

| Measure | Count | Share |
| --- | ---: | ---: |
| Same POS set on both sides | 20,527 | 68.4% |
| ≥1 Chinese POS has no English definition line | 5,663 | 18.9% |
| ≥1 English definition POS has no Chinese line | 3,065 | 10.2% |
| Both directions missing something | 743 | 2.5% |
| First translation POS == first definition POS | 22,867 / 25,308 | 90.4% |

Shares are of all 30,000 entries; entries with no POS-prefixed line on either
side fall outside the first four rows, so the shares do not sum to 100%.

The 90.4% first-POS match is misleading: it says nothing about sense order
inside a POS. `bank` is the counterexample: first POS is noun on both sides,
but the Chinese line starts with 银行 (financial) while all four English
definitions are river-bank senses.

Per-POS line counts are equal for 12,599 of 25,534 entries (49.3%), but equal
counts still do not imply alignment (one Chinese line can contain five glosses
while one English line covers only one of them). **Do not zip lines by index.**

### 2.3 Gloss volume and duplication

Gloss = a comma/semicolon-separated item inside a translation line. This is a
display unit, not a validated sense.

| Measure | Value |
| --- | ---: |
| Glosses per entry | mean 3.6, median 3, p75 5, p90 7, p95 8, p99 14, max 37 |
| Glosses per line | mean 2.3, median 2, p90 4, p99 7, max 13 |
| Entries with ≥5 glosses | 7,989 (26.6%) |
| Entries with ≥10 glosses | 1,005 (3.4%) |
| Entries with ≥15 glosses | 236 (0.8%) |
| Entries with exactly 1 gloss | 5,774 (19.2%) |
| Entries with exactly 1 translation line | 15,969 (53.2%) |
| 1 POS + ≥8 glosses | 433 |
| ≥2 POS + ≥8 glosses | 1,537 |

Duplication:

- **5,538 entries (18.5%)** have an exact duplicate gloss after normalisation;
  **5,401 (18.0%)** remain duplicates after removing whitespace/punctuation.
  Some duplicates are legitimate across POS (`run` has 跑 as both noun and
  verb), so this is an upper bound on removable noise; never dedupe across
  different POS clusters.
- **8,836 entries (29.5%)** have a gloss that is a substring of another gloss
  (e.g. 跑 / 奔跑). This is often semantic overlap, not always noise.
- Duplicates are worst across domain lines: e.g. `ability` has “能力” in both
  the general line and the `[经]` line.

Length:

- Translation line: mean 13.9 chars, median 12, p90 23, p99 44, max 200.
- Definition line: mean 55.0 chars, median 47, p90 97, p99 171, max 433.

### 2.4 Domain, register, and form notes

- **9,210 translation lines (19.5%)** are domain-tagged; **9,045 entries
  (30.1%)** contain at least one. Top tags: `[医]` 2,504, `[计]` 2,155,
  `[法]` 1,700, `[化]` 1,290, `[经]` 1,039, `[机]` 256, `[电]` 186,
  `[建]` 52. There are 26 distinct tags.
- **4,241 entries** have a domain line with at least one gloss that also
  appears in a non-domain line. Dedupe at the **gloss** level, not the line
  level: `abdomen` has “腹部” in both the general and `[医]` lines (safe to
  drop one); `ability` has “能力, 才干” + `[经] 能力, 才能` (keep “才能”);
  `run` has “运行” in the verb line and `[计] 运行` (keep the Computing label
  because it carries “when to use it”, even though the gloss text repeats).
- **895 entries (3.0%)** have only domain-tagged translation lines, e.g. `AA`,
  `ABS`, `acet`, `ADMIN`. Many are technical acronyms, not learner words.
- Register/usage tags are rare: 106 lines, 38 distinct. Top: `<美>` 16,
  `<英>` 14, `<主英>` 14, `<圣经>` 7, `<俚>` 6, `<口>` 5. They currently
  become `【英】` etc. via `styleAngleTags` and render inline.
- **146 entries (0.5%)** contain an inflection note such as
  “run的过去式和过去分词” or “abide的过去式和过去分词”. These are currently
  numbered as if they were meanings (see `run` sense 5). They belong under
  “Forms” or a base-word link, not in the meaning list.
- 16 translation lines contain malformed angle artifacts (`<X>`, `<DDX>`,
  `<<圣经>>`). Cheap to clean at parse time.

Definition noise:

- 466 definition lines have no POS prefix. Of these, **268 are continuation
  fragments in 172 entries** (a long definition was split across lines), e.g.
  `against`, `unless`, `anything`. The current UI shows each fragment as a
  separate definition. Merge continuation lines.
- 765 definition lines (1.5%) contain quote/semicolon artifacts from the
  upstream text; 25 entries have exact duplicate definition lines.

### 2.5 Truncation in the bundled core

The core builder stores at most **8 translation lines** and **4 definition
lines**. Translation truncation never binds (raw max is 7 lines). Definition
truncation binds for **752 entries (2.5%)**; it drops **2,321 verb definition
lines**, 633 noun lines, 343 adjective lines, and 41 adverb lines. 144 entries
keep four noun definitions while later definitions in another POS are dropped.
Example: `accompanying` loses its adjective definition; `added` loses verb
senses. This matters for verbs, but it is a small share of the core. The
optional full pack has the same raw shape and is not capped by this script.

### 2.6 Concrete samples

#### run

- Chinese lines: noun 8 glosses (“跑, 赛跑, 奔跑, 奔跑的路程, 趋向, 流出,
  运转时间, 连续”); `vi.` 9; `vt.` 9; `a.` 3; inflection note; `[计]` 1.
- English definitions: **only four noun definitions** (baseball score, football
  play, regular trip, act of running). No verb definitions at all.
- Examples (pack v2): three, all verb uses (`running out`, `run away`,
  `ran across`).
- Structured view: Noun 8, Verb 18 (vi 9 + vt 9), Adjective 3, Computing 1.
  Exclude the inflection note. Do not present the four noun definitions as if
  they define the verb line.

#### bank

- Chinese: noun “银行, 堤, 岸” + `[医] 库`.
- English: four noun definitions, all river-bank/ridge/row/reserve senses.
  **No financial “bank” definition.**
- Examples: “get a loan from a bank” (noun, financial), “You can bank on that”
  (verb — not in ECDICT's Chinese POS set), “Bank robbery…” (noun).
- This single word disproves both naive ideas: “zip translations and
  definitions” and “filter examples by ECDICT POS”. Show the medicine sense as
  a specialist row; keep definitions separate.

#### set

- Chinese: noun 5, `vt.` 12, `vi.` 6, `a.` 7, `[计]` 1 = 32 glosses.
- English: four noun definitions only.
- Examples: all verb/participle (`set a bad example`, `set on going`, `set
  free`). The noun group has definitions but no examples; the verb group has
  examples but no definitions.
- This is the case for accordion groups and for permitting a group with only
  one side present.

#### get

- Chinese: `vt.` 8, `vi.` 3, noun 4, `[计]` 1.
- English: one noun definition (tennis return) + three verb definitions.
- Examples: all verb.
- POS grouping is useful here; English definitions can carry noun/verb chips
  in a separate panel.

#### however

- Chinese: `adv.` 3 (“然而, 无论如何, 究竟怎样”), `conj.` 2 (“然而, 可是”).
- English: four adverb (`r.`) definitions, no conjunction definition.
- Examples: all concessive “however + adjective/adverb” uses (adverb).
- Two groups, five glosses: show both expanded, no accordion needed.

#### make

- Chinese: `vt.` 12, `vi.` 5, noun 3.
- English: four verb definitions.
- Examples: all verb.
- Two groups, 20 glosses: grouped/accordion boundary case.

### 2.7 Phrase entries, names, inflections

- 1,055 phrase entries (3.5%). Many have no POS prefix (`a bit`, `according
  to`); parsing must not invent a POS from the first token.
- 352 all-caps headwords; 421 entries explicitly flagged as proper names
  (“人名/地名”); several hundred more have parenthetical notes such as
  “男子名”, “姓氏”. These clutter learner search results. Consider a “Name”
  label or excluding them from the visible core later; do not silently drop
  them in P0.
- 1,158 entries have bogus one-character or stop-word “forms” in `exchange`
  (`1:i`, `1:d`, `1:p`, `1:t`, `1:r`). This is the root cause of the 33
  misattributed examples in §4.

### 2.8 WordNet mapping is excellent for English, blind for Chinese

Using WordNet 3.1 and matching ECDICT definitions by normalised gloss, then by
the gloss head before the first `;`/quote:

| Measure | Value |
| --- | ---: |
| Definition lines matched to a synset | 48,767 / 50,364 (96.8%) |
| Exact full-gloss match | 25,080 |
| Head match (example clause stripped) | 23,685 |
| Entries with ≥1 definition | 26,765 |
| Entries with all definitions matched | 25,651 (85.5% of 30k) |
| Entries with ≥1 matched definition | 26,141 (87.1%) |
| Entries with >1 distinct synset | 12,941 |
| POS mismatch between ECDICT prefix and synset | 161 lines (0.3%) |
| Mean per-entry match rate | 97.0% (median 100%) |
| Entries that would gain mapped definitions from uncapped raw ECDICT | 692 (3,277 extra lines) |

The matching signal is the gloss, not the lemma: lemma-only matching is
ambiguous for polysemous words (`bank`, `run`, `set` have many synsets per
lemma), while the ECDICT definition text is almost always a WordNet gloss.
What it buys: stable synset IDs, canonical POS, a way to dedupe definitions,
and optional “related words by sense”. What it does **not** buy: a Chinese gloss
per synset. WordNet has no Chinese. WordNet sense order is also not usage
order: `bank`'s first synset is “sloping land”, not a financial institution;
`run`'s ECDICT definitions are only noun senses. `index.sense` tag counts are
mostly 0 for these words, so they cannot be used to rank senses reliably.

OMW/Chinese WordNet could theoretically map synsets to Chinese lemmas, but its
coverage, version match, and licence were **not validated** here. Treat it as a
P2 research item, not a P0 dependency.

### 2.9 Character clustering is not sense structure

Clustering glosses by shared Chinese characters, within an entry:

- 24,226 entries have ≥2 glosses.
- 88.1% merge at least two glosses; mean components/glosses = 0.50.
- `bank`: 4 glosses → 4 components (no merge; correct separation).
- `run`: 31 glosses → 9 components (merges synonyms but still 9).
- `good`: 11 glosses → **1 component** (over-merges noun and adjective senses).
- `ability`: 4 glosses → 1 component (duplicate “能力” connects everything).

It is too coarse and too arbitrary for sense numbering. At most, use it as a
visual “related gloss” chip hint, or not at all in P0.

---

## 3. Strategy evaluation

| Strategy | Offline feasibility | Coverage estimate | Failure modes | Licence | Build/runtime cost | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| **(a) POS prefix grouping** | Trivial regex at runtime; works on core and full pack | 92.3% of entries have POS; only 19.0% have ≥2 POS; 73.3% single POS | `a.` vs article `a`; `vt.`/`vi.` both map to verb; POS sets disagree 31.6% of the time in at least one direction; 7.7% no POS; domain lines have no POS | ECDICT MIT | ~100 lines + tests; negligible runtime | **P0 backbone.** Group, don't claim senses. |
| **(b) Split comma glosses** | Trivial; no data | 100% of lines; median 2 glosses/line; 26.6% entries ≥5; 3.4% ≥10 | Commas mix synonyms and distinct senses; no delimiter; 18% exact/near duplicates; technical explanations contain commas/colons; splitting `run` into 31 rows is worse than today | None | Negligible | **Use as display chips/expand only.** Never number each comma item as a sense. |
| **(c) Map definitions to WordNet synsets** | High; precompute at pack-build time; 53 MB WordNet dict is not shipped | 96.8% of definition lines; 85.5% entries complete; 12,941 entries with >1 synset | No Chinese alignment; ECDICT definitions incomplete (bank/run); WordNet sense order ≠ frequency; 10.8% no definitions; 692 entries need raw ECDICT; 0.3% POS mismatch | WordNet License (permissive, attribution) | 1–2 days build script + small map; runtime tiny if precomputed | **P2 for IDs/dedupe.** Do not use for Chinese sense ordering. |
| **(d) Cluster Chinese lines by shared characters** | Cheap runtime | 88.1% of entries with ≥2 glosses merge at least one pair | Over-merges (`good` 11→1), under-merges true synonyms with no shared characters, merges across POS unless constrained; homographs | None | Negligible | **Not a sense model.** Optional visual hint only. |
| **(e) Hand-authored overrides** | Fully offline; JSON bundled | Targeted: 1,571 “pain” entries (multi-POS ≥8 glosses or ≥12 glosses); top 50 cover 76% of their examples, top 100 86%, top 200 93% (the list includes function words; exclude them from the authoring queue) | Manual cost; stale after data updates; 3-locale content review; overrides are Simplified Chinese unless a Traditional variant is authored; risk of inconsistent voice | App licence for authored text; ECDICT-derived content MIT | 5–10 min/word for presentation overrides (50 words ≈ 5–8 h); 30–60 min/word for full sense alignment (100 words ≈ 50–100 h) | **P1 top 50 presentation overrides; P2 full senses for 100–200.** |

**Recommendation:** P0 is (a) + conservative (b) + cleanup, not true sense
disambiguation. True sense structure requires (c) plus Chinese alignment or (e);
the data does not support inventing it automatically.

---

## 4. Example-to-sense alignment

### 4.1 Actual coverage (the manifest number is misleading)

Published `souzi-examples-v2.json.gz`:

- 19,385 keys / 46,668 examples total.
- **11,279 English (Latin-script) keys / 25,510 English examples.**
- 8,106 Chinese keys / 21,158 Chinese examples.
- The “19,385 English words” claim in the task and the “19,000 words” copy in
  the app are wrong: 19,385 is **both directions combined**.

Against the 30k core:

- **11,279 / 30,000 English headwords have ≥1 example (37.6%).**
- 3,465 words have 1 example; 1,395 have 2; 6,418 have 3 (max 3).
- Coverage by frequency tier (rank = min BNC/FRQ; includes function words):
  top 500: 80.0%; top 1,000: 88.8%; top 2,000: 92.2%; top 3,000: 90.9%;
  top 5,000: 85.0%; top 10,000: 68.5%.
- A fresh rebuild from current Tatoeba exports reproduces 11,278 words, so the
  pack and script agree. The discrepancy is only in how “words” is reported.

Example length: mean 7.9 words, median 7, p90 13, max 16 (by build filter).

### 4.2 Can examples be assigned to POS cheaply?

A rule-based classifier (determiner/preposition → noun, modal/`to`/auxiliary →
verb, `very`/copula → adjective, morphology, sentence-initial imperative) on the
25,510 English examples:

| Measure | Count | Share |
| --- | ---: | ---: |
| Examples for entries with a POS set | 23,666 | 92.8% |
| Classified by rules | 16,591 | 65.0% of all English examples; 70.1% of with-POS |
| Classified POS is in the entry's POS set | 11,876 | 71.6% of classified; 46.6% of all |
| Classified POS is not in the entry's POS set | 4,715 | 28.4% of classified |
| Unknown | 6,905 | 29.2% of with-POS |

The 28.4% disagreement is a mix of tagger errors (`an abandoned village` tagged
noun) and incomplete ECDICT POS (`bank on` is a verb example for an entry whose
Chinese lines are noun-only). **Therefore: do not hard-filter examples by POS.**
At best, attach a POS chip when the rule is confident and keep everything else
in a general list.

If you did filter to “classified and POS in the entry's set”, **11,876 of
25,510 English examples (46.6%)** would survive; requiring a content word from
an English definition keeps **4,697 (19.7%)**; requiring ≥2 overlapping words
keeps **198 (1.2%)**. The last two are too aggressive and would remove the
examples users need.

Examples per POS group for multi-POS entries:

- 2,765 multi-POS entries have ≥1 classified example.
- 2,161 cover exactly 1 POS group; 402 cover 2; 2 cover 3; 200 cover 0.
- Examples almost never populate every POS group. `run` gets three verb
  examples and zero noun examples; `set` gets verb/participle only.

### 4.3 Can examples be attached to a definition/sense?

Lesk-style overlap between the example sentence and the entry's English
definition glosses (content words, stopwords removed):

- 4,697 / 23,884 examples (19.7%) share at least one content word with any
  definition.
- Unique best definition: 3,194 / 15,868 (20.1%).
- Unique best definition with ≥2 overlapping words: 198 / 15,868 (1.2%).

Requiring a definition collocate would drop ~80% of examples and leave many
words with none. `bank` is the canonical failure: the examples are about
financial banks; the definitions are about river banks, so overlap is zero.
**Do not attach examples to senses from ECDICT definitions.**

### 4.4 Existing example-pack bugs to fix (P1)

- **33 examples (0.13%) do not contain the headword or a valid inflected form
  under a strict check** (two are curly-apostrophe artifacts in the check
  itself, so the real number is ~31). Examples: `abashed` shows “I forgot to
  bring my I.D. card.” because its `exchange` contains `1:d`; `abiding` shows
  “I have to go to sleep.” because its exchange contains `1:i`; `show off`
  shows “I shouldn't have logged off.” because “off” is treated as a form.
- 1,158 entries have such one-character/stop-word forms. The build script's
  `load_core()` must ignore exchange codes `0` and `1` (lemma/lemma variant)
  when building `form_to_base`, and skip forms shorter than 2 characters or in
  STOPWORDS.
- 8 phrase-key examples lack the full phrase (`black market` → “black hat”,
  `machine gun` → “cotton candy machine”, `show off` → “logged off”). Match
  multi-word keys as full phrases, not component words.
- **48.5% of English example translations (12,384 / 25,510) contain
  Traditional characters** (e.g. “你可以相信那個。”). The UI tags them
  `lang="zh"` and shows them unchanged in all locales. At minimum detect and
  tag the script; ideally store a Simplified and/or Traditional variant or
  convert at build time with OpenCC and review.

### 4.5 Risk of a misleading example

- **Low if examples stay a separate “Examples” section.** Tatoeba sentences are
  natural usage; the main risk is showing a different sense than the gloss the
  user is reading. A short note (“Examples may show a different meaning”) is
  enough; do not claim sense ownership.
- **Medium if examples are attached by POS.** The heuristic disagrees with
  ECDICT POS for 28% of classified examples; a wrong chip next to a group
  implies a relationship that is not there.
- **High if examples are attached by definition overlap.** Only 20% have any
  signal and 1.2% have strong signal; the rest would be arbitrary.

**Recommendation:** P0 shows examples globally with target highlighting. P1 adds
a POS chip only when the build-time classifier is confident, and optionally
shows one matching example inside a POS group. Never hide an example solely
because its POS is unknown.

---

## 5. UX design

### 5.1 Smallest useful model

The data supports **part-of-speech groups of source clusters**, not numbered
senses. This is the smallest model that is honest and useful:

```ts
export type PosKey =
  | "noun" | "verb" | "adjective" | "adverb" | "pronoun"
  | "preposition" | "conjunction" | "numeral" | "article"
  | "interjection" | "auxiliary" | "abbreviation" | "phrase" | "other";

export type DomainKey =
  | "computing" | "medicine" | "law" | "chemistry" | "economics"
  | "engineering" | "electronics" | "architecture" | "sports"
  | "military" | "biology" | "geology" | "nautical" | "aviation"
  | "agriculture" | "finance" | "business" | "other";

export type RegisterKey =
  | "british" | "american" | "informal" | "slang" | "formal"
  | "figurative" | "archaic" | "dialect";

export interface TranslationCluster {
  /** POS prefix removed; commas preserved because they are source content. */
  text: string;
  /** Split only for chips/expand; NOT separate senses. */
  glosses: string[];
  /** Undefined for a bare [计]-style domain line or a bare phrase gloss. */
  pos?: PosKey;
  /** Keep "n.", "vt.", "vi.", "a.", "ad." for transitivity/grammar. */
  rawPos?: string;
  domain?: DomainKey;
  register: RegisterKey[];
  kind: "meaning" | "inflection-note";
}

export interface DefinitionLine {
  text: string;
  pos?: PosKey;
  /** P2: WordNet 3.1 offset, e.g. "n:13389491". */
  synset?: string;
}

export interface SenseGroup {
  kind: "pos" | "specialist" | "unclassified";
  /** Set for kind === "pos". */
  pos?: PosKey;
  /** Set for kind === "specialist". */
  domain?: DomainKey;
  clusters: TranslationCluster[];
  glossCount: number;
  source: "ecdict" | "override";
}

export interface EnglishSenseView {
  groups: SenseGroup[];
  /** Shown in a separate panel; never nested under a Chinese cluster in P0. */
  definitions: DefinitionLine[];
  /** Definitions whose POS has no Chinese group. */
  unmatchedDefinitions: DefinitionLine[];
  mode: "plain" | "grouped" | "accordion";
  flags: Array<
    | "no-pos" | "no-definitions" | "domain-only" | "pos-mismatch"
    | "many-glosses" | "phrase" | "has-form-note"
  >;
}
```

P1 adds optional example metadata:

```ts
export interface SenseExample extends ExampleSentence {
  pos?: PosKey;
  /** The surfaced form, e.g. "ran" for run. */
  form?: string;
  /** Character offsets for highlighting; -1 if not found. */
  start?: number;
  end?: number;
  /** Script of the Chinese translation, for correct lang tagging. */
  script?: "Hans" | "Hant";
}
```

Do **not** add `senseIndex` or `senseCount` until overrides/OMW provide real
sense boundaries.

### 5.2 Rendering modes

Choose a mode in `buildEnglishSenseView(entry)`:

| Mode | When | Layout |
| --- | --- | --- |
| `plain` | 1 group (POS or unclassified), ≤4 glosses, no unique domain/register, no form note | Small POS label + Chinese line(s); no accordion, no counts |
| `grouped` | ≤2 POS groups and ≤8 glosses, or a single group plus a specialist line | Group headings (h3), all expanded; specialist row separate |
| `accordion` | ≥3 POS groups or >8 glosses or a very long group | POS jump chips; first group expanded, others collapsed; each group shows ≤2 clusters and ≤5 glosses per cluster before “Show N more” |

Entries with no POS at all never use `accordion`; they render flat, optionally
with a “Specialist” subsection.

This preserves the 45.7% simple entries (1 translation line, no tag, ≤3 glosses)
and the 19.2% with exactly one gloss. It only adds chrome where the data is
complex. Independently, English definitions are collapsed by default when the
entry is in `accordion` mode or has more than 3 definitions; simple/grouped
entries show them.

### 5.3 390 px wireframe (run)

```
← Back
run
/rʌn/
[Listen] [Save] [Copy]

┌─ MEANINGS ───────────────────────────┐
│ [Noun] [Verb] [Adjective] [Computing]│  ← jump chips
│                                      │
│ ▸ Noun            8 meanings        │
│ ───────────────────────────────────  │
│ ▾ Verb            18 meanings       │
│   vi.                                │
│   跑, 奔跑, 跑步, 赛跑, 竞赛 +4      │  ← +4 expands this source cluster
│   vt.                                │
│   使跑, 参赛, 追究, 驾驶 +5          │
│ ───────────────────────────────────  │
│ ▸ Adjective       3 meanings        │
│ ───────────────────────────────────  │
│ ▸ Computing       1 meaning         │
└──────────────────────────────────────┘

┌─ ENGLISH DEFINITIONS ────────────────┐
│ [Show 4 definitions]                 │  ← collapsed for complex entries
└──────────────────────────────────────┘

┌─ EXAMPLES ───────────────────────────┐
│ [verb] I'm <running> out of ideas.   │
│        我没主意了。                   │
│ [verb] Why did you try to <run> away?│
│        为什么你企图逃走？             │
│ [Show 1 more]                        │
└──────────────────────────────────────┘

┌─ FORMS ──────────────────────────────┐
│ [ran] [running] [runs]               │
└──────────────────────────────────────┘
```

Key choices:

- **No “Quick meaning” summary.** Picking a “core” gloss would invent a
  frequency ranking that ECDICT does not provide. The jump chips and the first
  expanded group are the summary.
- **One expanded group at a time** in accordion mode. “Expand all” is optional
  and user-initiated; do not default to it.
- **Source clusters stay intact.** Do not split “跑, 赛跑, 奔跑…” into separate
  rows; the comma list is one source meaning cluster. The `+4` button expands
  the cluster in place.
- **English definitions are separate.** For `bank`, nesting them under the
  Chinese noun line would imply “银行 = sloping land”. A separate panel with
  POS chips is honest. The panel can be collapsed by default when there are
  >3 definitions or the entry is in accordion mode.
- **Examples are separate.** Highlight the target; add a POS chip only when the
  pack supplies a confident POS. No sense attachment in P0.
- **Specialist meanings** get a compact row or their own group at the end, not
  a numbered sense mixed with general meanings. If the entry has only
  specialist meanings (895 entries), show them as the main meanings, labelled
  with the domain. A specialist row may repeat a general gloss (run →
  Computing · 运行); keep it when the domain label adds “when to use it”, and
  label the row as a usage note rather than a new sense.
- **No empty groups.** If a POS has no Chinese lines, it is not a group. If a
  translation POS has no English definitions, do not render an empty English
  sub-block.

### 5.4 Labels in plain language

English UI:

| Key | English | zh-Hans | zh-Hant |
| --- | --- | --- | --- |
| noun | Noun | 名词 | 名詞 |
| verb | Verb | 动词 | 動詞 |
| adjective | Adjective | 形容词 | 形容詞 |
| adverb | Adverb | 副词 | 副詞 |
| pronoun | Pronoun | 代词 | 代詞 |
| preposition | Preposition | 介词 | 介詞 |
| conjunction | Conjunction | 连词 | 連詞 |
| numeral | Number | 数词 | 數詞 |
| article | Article | 冠词 | 冠詞 |
| interjection | Interjection | 感叹词 | 感嘆詞 |
| auxiliary | Auxiliary verb | 助动词 | 助動詞 |
| abbreviation | Abbreviation | 缩写 | 縮寫 |
| phrase | Phrase | 短语 | 短語 |
| computing | Computing | 计算机 | 電腦 |
| medicine | Medicine | 医学 | 醫學 |
| law | Law | 法律 | 法律 |
| chemistry | Chemistry | 化学 | 化學 |
| economics | Economics | 经济 | 經濟 |
| engineering | Engineering | 机械 | 機械 |
| electronics | Electronics | 电子 | 電子 |
| architecture | Architecture | 建筑 | 建築 |
| british | British English | 英式英语 | 英式英語 |
| american | American English | 美式英语 | 美式英語 |
| informal | Informal | 口语 | 口語 |
| slang | Slang | 俚语 | 俚語 |
| formal | Formal | 正式 | 正式 |
| figurative | Figurative | 比喻 | 比喻 |
| archaic | Old use | 古旧 | 古舊 |
| dialect | Dialect | 方言 | 方言 |

Notes:

- Spell out the POS in the group heading. Do not make “n.” the only label.
  Keep `n.`/`vt.`/`vi.` as a small secondary label on the cluster so
  transitivity is not lost.
- For `vt.`/`vi.`, add accessible labels “transitive verb” / “intransitive
  verb” and Chinese “及物动词” / “不及物动词” in P1. In P0, keep the raw
  abbreviation with an `aria-label`.
- Unknown domain/register tags: show the raw tag plus a generic localised
  “Specialist” label. Never machine-translate a tag silently.
- Counts: “{{count}} meanings” / “{{count}} 条释义” / “{{count}} 條釋義”.
  This is an upper bound (glosses, not validated senses), but it is what users
  see; do not call them “senses” in UI.

### 5.5 Accessibility and older readers

- **Type:** new labels at least `1rem` (16 px); group headings `1.125–1.25rem`;
  counts `0.9375rem` (15 px). Do not reuse the 0.75rem kicker size for
  essential labels. The app already follows the device text size; test at
  200% zoom.
- **Headings:** `h1` word, `h2` “Meanings”, `h3` each POS group, `h2`
  “English definitions”, `h2` “Examples”. Do not skip levels.
- **Accordion:** `<h3><button aria-expanded aria-controls>…</button></h3>`;
  the button's accessible name includes POS and count, e.g. “Verb, 12
  meanings, collapsed”. Toggle keeps focus on the button. No focus moves on
  expand.
- **Language tags:** Chinese glosses `lang="zh-Hans"` (ECDICT is Simplified:
  only 3 of 47,243 lines contain Traditional characters). English definitions
  and examples `lang="en"`. Chinese example translations: detect script and tag
  `zh-Hans`/`zh-Hant`; 48.5% are currently Traditional.
- **Target highlight:** wrap the matched surface form in `<mark>`; keep the
  sentence as one text node for screen readers. Do not insert separators or
  break words. If no exact form is found, no highlight.
- **Color:** POS/domain labels must be text, not color alone. Chips need a
  visible border and ≥4.5:1 contrast. Touch targets ≥44×44 px for group
  headers and expansion buttons.
- **No tiny uppercase Chinese.** Uppercase/letter-spacing works for English
  kickers but not for Chinese labels; use normal case for zh.
- **Copy:** copy grouped text with POS headings and source clusters; skip
  duplicate domain lines and inflection notes. Keep the word and phonetic on
  the first line.

### 5.6 When data is ambiguous — do not invent structure

| Data situation | What to render |
| --- | --- |
| No POS prefix at all (2,299 entries) | Flat “Meanings” list; no group headings; specialist lines separated; no guessed POS |
| One POS, ≤4 glosses | Plain meaning card; small POS label only |
| One POS, many glosses | One group, clusters intact, each cluster expands after 5 glosses |
| Chinese POS set ≠ English POS set | Chinese groups from translations; English definitions in a separate panel with POS chips; unmatched definitions under “More English definitions” |
| Definition continuation fragments | Merge into the previous definition before rendering |
| Translation line is an inflection note | Exclude from meanings; show under Forms/base word. If it is the only line (`abode`), render a “Form of X” note with a base-word link instead of an empty meaning panel |
| Domain line duplicates a general gloss | Dedupe identical glosses, keep unique ones and the domain label; if the line becomes empty, show a compact “Also used in Computing” note rather than deleting the usage information |
| Only domain lines | Show them as the main meanings with domain labels; do not show an empty general section |
| No English definitions | Hide the panel; no empty placeholder |
| Phrase with no POS | Flat meaning; “Phrase” label only if `word` contains a space and no POS exists; do not infer from the first token |
| Multiple comma glosses | Show one source cluster; chips/expand; never number each comma item |

### 5.7 What NOT to do

- **Do not number every comma-separated gloss.** `run` would become 31 rows;
  `set` 32.
- **Do not number source lines as “senses” either.** `vi.`/`vt.` are grammar
  variants, not senses; ECDICT lines are clusters of synonyms.
- **Do not zip Chinese lines and English definitions by index.** Equal per-POS
  counts occur in 49.3% of entries, but equality is not alignment; `bank` is
  the counterexample.
- **Do not put English definitions under a specific Chinese gloss/POS group**
  in P0. They may describe different senses. A separate panel with POS chips is
  safer.
- **Do not attach examples to senses by word overlap.** Only 20% have any
  signal, 1.2% strong; `bank` would attach financial examples to river-bank
  definitions.
- **Do not hide examples because their POS is unknown or disagrees with
  ECDICT.** ECDICT's POS set is incomplete (`bank on`).
- **Do not merge all glosses that share a Chinese character.** `good` 11→1
  over-merges noun/adjective senses.
- **Do not dedupe the same gloss across different POS.** 跑 is a valid noun
  and verb gloss for `run`; only remove duplicates inside one source cluster
  or redundant domain entries.
- **Do not drop specialist meanings silently.** 895 entries are domain-only;
  they would become empty.
- **Do not reorder senses by WordNet sense number.** It is not usage
  frequency.
- **Do not translate dictionary content in i18n catalogs.** Only UI labels and
  chrome belong in the locale files.
- **Do not use 10–12 px labels for POS/domain/register.** The accessibility
  audit already flags tiny badges.

### 5.8 Mock validation

A throwaway HTML mock of the `run` layout is at
`/tmp/souzi-analysis/senses/mock.html` (not committed). Playwright at 390×844 and
320×844:

- 390 px: scrollWidth 390, no horizontal overflow.
- 320 px: scrollWidth 320, no horizontal overflow.
- Current live `run` entry at 390 px: 1,843 px (with four English definitions
  visible).
- Mock with English definitions **collapsed** (intended default for a complex
  entry): 1,742 px. Comparable height, but the meaning wall is replaced by four
  group rows, two visible source clusters, and target-highlighted examples.
- Mock with English definitions **expanded**: 2,003 px. Longer than today,
  which is why definitions should stay collapsed for complex entries.

The mock is a layout check, not a production component. It does not prove
comprehension; run a small usability test with 5 older readers before shipping
the accordion defaults.

---

## 6. Improvement points beyond sense grouping

1. **Domain-tag noise.** 9,210 lines / 30.1% of entries; 4,241 have at least
   one gloss that repeats a general gloss. Move domain senses to a “Specialist”
   row and dedupe at the gloss level, but preserve the domain label when it
   carries usage information (e.g. `run` → Computing). This cleans up repeated
   text without erasing “when to use it”.
2. **Redundant English definitions.** 25 duplicate lines; 765 quote/semicolon
   artifacts; 172 entries with continuation fragments. Merge/dedupe/strip.
3. **Inflection notes as meanings.** 146 entries show “X的过去式/过去分词” as a
   numbered sense. Move to Forms; link to the base word (`run` → `ran`,
   `abode` → `abide`).
4. **Example pack integrity.** ~31 misattributed examples (33 under a strict
   check); 1,158 entries with bogus one-char/stop-word exchange forms; 8
   phrase-component false matches.
   Fix `load_core()` and phrase matching; bump pack version.
5. **Example script mixing.** 48.5% of English example translations contain
   Traditional characters. Tag the script now; convert/store variants in P1/P2.
6. **Example coverage reporting.** “19,000 words” is both directions combined.
   Correct copy to “11,279 English words + 8,106 Chinese words” or “19,385
   words in both directions”.
7. **Search-result wall.** `EnglishResultCard` joins the first two translation
   lines, so `run` shows two long lines in search results. Show the first POS +
   first 3 glosses + “+N”; reuse the parser.
8. **Proper names/acronyms.** 352 all-caps headwords; 421 name-flagged; hundreds
   of parenthetical “男子名/姓氏”. Consider a “Name” label or de-prioritising
   them in search; do not silently remove in P0.
9. **Phrase entries.** 1,055 (3.5%); many lack POS; example phrase matching is
   fragile. Give them a flat “Phrase” layout and full-phrase example checks.
10. **Full-pack parity.** The optional 770k sqlite stores raw translation and
    definition strings with `pos` empty. The same runtime parser must work on
    it; test on a sample of 1,000 full-pack entries. The core's 4-definition
    cap hides 2,321 verb definition lines for 752 entries; the full pack may
    show more.
11. **Chinese entries.** CC-CEDICT definitions are slash-separated and already
    sense-like; do not force the English POS model onto them. Classifiers are
    handled separately.
12. **Traditional Chinese content.** ECDICT glosses are Simplified (3/47,243
    lines Traditional). A zh-Hant UI currently shows Simplified dictionary
    content. If the product wants Traditional content, build a reviewed
    conversion or offer a content-script setting; do not silently mix.

---

## 7. TODO handover

### P0 — POS-grouped meanings, noise cleanup, honest layout

**Goal:** make `run`, `set`, `get`, `make`, `bank` readable at 390 px without
inventing senses; leave simple entries unchanged.

Files:

- **New:** `src/lib/english-senses.ts`
  - POS prefix parser (`n.`, `vt.`, `vi.`, `v.`, `a.`, `ad.`, `adv.`, `prep.`,
    `conj.`, `pron.`, `num.`, `art.`, `int.`, `interj.`, `aux.`, `abbr.`,
    plus conservative `pl.` → noun, `vbl.` → verb, and `other` for
    `comb.`/`na.`/`phr.`/`pref.`/`quant.`/`un.`).
  - Domain parser (`[计]` → `computing`; unknown → `other` + raw tag).
  - Register parser (`<英>`/`【英】` → `british`; etc.).
  - Inflection-note detector.
  - Gloss splitter (display only); exact-duplicate removal **within a source
    cluster**; gloss-level domain dedupe that preserves unique domain glosses
    and the domain label. Do not dedupe across different POS clusters: the same
    Chinese word can be a valid noun and verb gloss.
  - Definition continuation merger, quote-artifact stripper.
  - Group builder preserving source POS order; `mode` classifier; flags.
- **Edit:** `src/components/EnglishEntryView.tsx`
  - Compute the view model once per entry.
  - Render `plain`/`grouped`/`accordion` modes.
  - Replace the current ordered translation list with POS groups/clusters.
  - Keep English definitions in a separate section with POS chips and
    collapse/expand.
  - Exclude inflection notes from meanings.
  - Highlight example targets (runtime search on the example text; no pack
    change).
  - Update copy action to grouped text.
- **Edit:** `src/components/EnglishResultCard.tsx`
  - Show first POS + first 3 glosses + “+N” instead of two long lines. (Can be
    P0 or P1; small.)
- **Edit:** `src/styles.css`
  - `.sense-panel`, `.sense-jump`, `.sense-group`, `.sense-head`,
    `.sense-count`, `.sense-cluster`, `.sense-pos`, `.sense-gloss`,
    `.sense-more`, `.domain-row`, `.definition-pos`, `.example-target`,
    `.example-pos`.
  - Use rem/em type tokens; min 44 px interactive rows; no 0.75rem essential
    labels.
- **Edit:** `src/i18n/locales/en.ts`, `zh-Hans.ts`, `zh-Hant.ts`
  - Add a `entry.senses` block: `meanings`, `partOfSpeech`, `meaningCount_one`
    / `_other`, `showMore`, `showFewer`, `englishDefinitions`,
    `showDefinitions`, `hideDefinitions`, `specialistMeaning`,
    `specialistMeanings`, `transitive`, `intransitive`, `noEnglishDefinition`,
    `example`, `examplesMayDiffer`, `pos.*`, `domain.*`, `register.*`.
  - All three catalogs; the i18n test enforces keys/placeholders/plurals.
- **Edit:** `src/types.ts` only if the model is shared with the pack loader;
  otherwise export types from `english-senses.ts`. Do not add `senseIndex`.
- **New test:** `src/test/english-senses.test.ts`
  - Fixtures for `run`, `bank`, `set`, `get`, `however`, `make`, `ability`,
    `a bit`, `abode`, `against`, `cluttered`.
  - Assertions: group counts, domain extraction, form-note exclusion, duplicate
    removal, continuation merge, mode selection, no-POS fallback, no empty
    groups, malformed tag cleanup.
- **Maybe new test:** `src/test/english-entry.test.tsx` if component tests are
  set up; otherwise Playwright.
- **New Playwright:** `tests/e2e/english-entry.spec.ts` (follow
  `playwright.config.ts`; the repo already has an e2e directory).
  - 390×844 and 320×844; open `run`; assert no horizontal overflow; group
    headers; keyboard toggle; `aria-expanded`; `h1/h2/h3`; screenshot.
  - Open `bank`; assert Medicine row and separate English definitions.
  - Open `ability`; assert plain mode (no accordion).
  - Switch zh-Hans/zh-Hant; assert translated POS/domain labels.

Data/pipeline: none. No manifest change. Works on core and full pack because
both store strings.

Acceptance:

- `run` renders 3 POS groups (Noun, Verb, Adjective) plus 1 specialist group
  (Computing), no numbered comma glosses, no “run的过去式和过去分词” as a
  meaning; with English definitions collapsed by default, page height is not
  greater than today's 1,843 px at 390 px; no horizontal scroll at 320 px.
- `bank` shows “银行, 堤, 岸” as the general noun meaning and “库” as a
  Medicine specialist row; English definitions are separate and POS-tagged.
- `ability` renders plain (no accordion); `a bit` renders flat with no POS
  group; `set`/`get` use accordion; `however` uses grouped.
- No entry renders an empty group or empty English panel. An inflection-only
  entry such as `abode` shows a “Form of abide” note, not an empty meanings
  card.
- Duplicate domain glosses are shown once.
- `pnpm test`, `pnpm i18n:check`, `pnpm build` pass.
- Screen reader smoke test: headings and expanded/collapsed names are sensible;
  Chinese/English content has correct `lang`.
- No source data modified; no new pack required.

Effort: **2–3 dev days**, plus 0.5 day accessibility/design review.

### P1 — Example pack v3, target highlighting metadata, top overrides

**Goal:** fix existing example data, add safe POS/offset metadata, and curate the
worst words without pretending to solve every sense.

Files/data:

- **Edit:** `scripts/build-tatoeba-examples.py`
  - `load_core()`: ignore `0:` and `1:` exchange codes; skip single-character
    and STOPWORD forms; normalize curly apostrophes before token matching.
  - Phrase matching: require the full phrase for phrase keys; do not add
    component words.
  - Store per example: `pos` (only when the rule is confident), `form`,
    `start`/`end` offsets, `script` (`Hans`/`Hant`) for the translation.
  - Optional: prefer shorter sentences, target near the start, common words;
    keep 3 per word (or 4 if the pack size is acceptable).
  - Add `englishWords` and `chineseWords` to the manifest; keep total `words`.
  - Bump `schema` to 2, version to 3.
- **Edit:** `src/types.ts`
  - `ExampleSentence`: `pos?: PosKey`, `form?: string`, `start?: number`,
    `end?: number`, `script?: "Hans" | "Hant"`, `sourceId?: number`.
- **Edit:** `src/lib/example-pack.ts`
  - Accept `schema: 1` and `schema: 2`; keep old installed packs working.
- **Edit:** `src/lib/example-sentences.ts`
  - Preserve new fields in merge; no behaviour change for old packs.
- **Edit:** `src/components/EnglishEntryView.tsx`
  - Target highlight using `start`/`end` when present, else a safe runtime
    search for the headword/valid form.
  - POS chip only when `example.pos` exists and is confident.
  - Optional: show one example under the matching POS group; keep the rest in
    the global Examples section.
  - Tag example translations with the detected `script`.
- **New:** `src/data/english-sense-overrides.json`
  - Presentation-only overrides for top ~50 pain words **after excluding
    function words and entries with no examples**: preferred POS order, hidden
    noise lines, domain mapping, a short note.
  - Schema: `{ version, words: { [word]: { order?: PosKey[], hide?: string[],
    domains?: Record<string, DomainKey>, note?: string } } }`.
  - Keep it small; do not rewrite glosses.
- **New:** `src/lib/sense-overrides.ts` or merge into `english-senses.ts`.
- **Edit:** `src/i18n/locales/*` for corrected downloads copy and any new
  override note label.
- **Edit:** `src/components/DownloadsView.tsx` / `SetupView.tsx` if the copy is
  hard-coded there; the current strings are in the locale files
  (`downloadSizeExamples`, `extrasExamplesSize`).
- **New test:** `src/test/sense-overrides.test.ts`
  - Every key exists in the core; every POS/domain key is valid; no override
    drops all meanings; no unknown gloss strings.
- **Edit:** `src/test/example-sentences.test.ts`
  - Schema 1 still loads; schema 2 fields merge; offsets/highlight; script tag.

Data build/release:

- Regenerate the example pack with the fixed script and `--version 3`; publish
  `schema: 2` manifest to `dict-manifest/examples/v3`, update
  `EXAMPLE_PACK_MANIFEST_URL` only if the path changes (manifest URL stays the
  same branch; version changes in payload).
- Verify: 0 examples without headword/valid form; 0 phrase-component matches;
  target offsets valid; English words 11,279 (±Tatoeba drift); Chinese words
  ~8,106; pack size ≤2.2 MB gz.
- Update `THIRD_PARTY_LICENSES.md` if the example metadata changes nothing
  licence-wise (Tatoeba CC BY 2.0 FR remains; attribution stays).

Acceptance:

- Existing schema 1 packs still load; v3 loads and shows target highlights on
  100% of examples where the form is present.
- POS chips appear only when the classifier is confident; no example is hidden
  because POS is unknown or disagrees with ECDICT.
- 0 misattributed examples in a 500-example spot check; no `show off` →
  “logged off” cases.
- Downloads copy states English and Chinese counts separately.
- Top 50 overrides have correct order/domain labels and pass the schema test.
- `pnpm test`, `pnpm build`, Playwright pass.

Effort: **3–5 dev days**, plus 5–10 hours of override authoring and one data
pack release.

### P2 — Real sense IDs, Chinese alignment, full overrides

**Goal:** move from POS groups to actual senses where the data can support it,
without shipping guesses.

Work:

1. **WordNet sense-ID pack.** Build a compact map from each core/full entry's
   definitions to WordNet 3.1 offsets/POS; store in a bundled `senses` map or an
   optional pack. Use it to dedupe definitions, provide stable IDs, and improve
   related words by sense. Do not reorder definitions by WordNet sense number;
   tag counts are too sparse to rank. Licence: WordNet (notice/attribution).
2. **Chinese alignment research.** Evaluate OMW / Chinese WordNet / Chinese
   Open Wordnet: coverage of the top 5k synsets, WordNet version match, licence
   compatibility (CC BY-SA? share-alike implications for the pack), and
   precision of lemma matching. Only ship if a 100-sense gold set reaches ≥90%
   precision; otherwise keep POS groups.
3. **Full sense overrides.** Author 100–200 high-value content words with
   aligned Chinese glosses + English definitions + examples. Require review for
   zh-Hans and zh-Hant; store a version. Start with the top 50 pain list plus
   user-reported words, not the whole 1,571.
4. **Full-pack verification.** Run the parser on 1,000 random entries from
   `ecdict-full-v1.sqlite.gz`; check POS coverage, domain tags, no-definition
   entries, and performance. The full pack stores raw strings; parsing must be
   lazy and cached per entry.
5. **Example sense alignment (only if precision is proven).** Use the P2 sense
   IDs and a gold set; attach examples only when the sense score is strong.
   Otherwise keep POS chips/global examples.
6. **Traditional Chinese content.** Decide whether to convert ECDICT glosses
   and Tatoeba translations for zh-Hant UI; if yes, build a reviewed OpenCC
   conversion and store both variants, or add a content-script setting. Do not
   convert silently at runtime.
7. **Search/saved previews.** Reuse the parser in `EnglishResultCard`,
   `SavedView`, and `EnglishHistoryWord` previews; show one POS + 3 glosses.
8. **Usability test.** 5–8 older readers, 390 px, tasks: “What does `run` mean
   here?”, “Which meaning is computing?”, “Find an example of `bank` as a
   verb.” Measure time and errors; adjust accordion defaults.

Acceptance:

- Sense IDs cover ≥95% of definitions for the top 5k words; no definition is
  lost or duplicated.
- Any Chinese alignment shipped has a documented gold-set precision ≥90%.
- Full pack parser handles 1,000 sampled entries without errors and without a
  noticeable entry-open delay.
- Top 100 pain words have curated structure; no user-visible invented senses.
- zh-Hant content is either reviewed or clearly labelled as Simplified.
- Playwright visual tests at 390/320; no horizontal overflow; type scaling at
  200%.

Effort: **2–4 weeks**, mostly data/authoring/review; engineering is smaller.

---

## 8. Open questions / uncertainties

1. **No lookup telemetry.** Priority is based on frequency ranks, gloss counts,
   and example coverage, not actual user queries. The “pain list” may not match
   real usage.
2. **POS tagger accuracy is unmeasured.** The 70% classified / 28% disagreement
   numbers are from a heuristic, not a gold set. Build a 100-example gold set
   before showing POS chips broadly.
3. **WordNet head matching is not semantically validated at scale.** 96.8%
   string coverage is not 96.8% correctness; homographs and head matches may be
   wrong. Sample 100 matches before using IDs in UI.
4. **OMW/Chinese WordNet coverage and licence are unknown.** Do not plan P2
   around it until measured.
5. **Full pack behaviour is unmeasured.** The 770k pack may have more noise,
   missing POS, and different definition truncation.
6. **Chinese entries are unmeasured.** CC-CEDICT import is user-supplied and
   not redistributed; do not assume the English model applies.
7. **Traditional/Simplified product decision is open.** 48.5% of English
   example translations are Traditional; ECDICT glosses are Simplified. The
   current UI shows mixed content under `lang="zh"`.
8. **The manifest/UI “19,385 words” claim is wrong.** Correct it in P1; it is
   likely eroding trust among users who install the examples pack expecting
   English coverage.
9. **Accordion defaults need user testing.** Collapsing groups helps density but
   may hide the meaning an older reader needs. The mock is a layout check, not a
   comprehension study.

---

## 9. One-paragraph recommendation

Ship P0 as “structured meanings”, not “senses”: group the existing ECDICT
translation clusters by POS, keep the comma lists intact, move domain-tagged
lines into a labelled specialist row, remove duplicate glosses, exclude
inflection notes, collapse long groups, and keep English definitions in a
separate POS-tagged panel with a clear warning that they may cover different
senses. Highlight example targets and keep examples global. This is honest,
cheap, and directly addresses the wall for the 26.6% of entries with ≥5 glosses
and the 30.1% with domain noise. Then fix the example pack and add presentation
overrides for the top 50 words. Only after a gold-set evaluation should the
project invest in WordNet/OMW alignment or numbered senses.
