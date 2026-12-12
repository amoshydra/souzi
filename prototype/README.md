# LLM-first redesign prototype

A clickable prototype of the intended product shape: **the generated entry is the
page**, not a section under a static one.

## Run

```bash
LLM_API_KEY=… python3 prototype/server.py --port 8120
# open http://127.0.0.1:8120/
```

The key stays on the machine; the browser never sees it.

## Flow (mirrors the shipped app)

1. **Boot splash** — brand mark and spinner while the app opens.
2. **Onboarding** — language (English / 简体 / 繁體), welcome, offline dictionary
   cards, then model connection with a real test call. Progress dots,
   Back/Continue, persisted completion.
3. **Home** — brand header, large search field, "Try" chips, and recent lookups
   (removable, clearable).
4. **Typing replaces the content** — the home sections give way to a suggestion
   list (English frequency-ranked, Chinese HSK-tagged) with keyboard navigation.
5. **Entry** — the generated document, with word links, More examples, extras
   skeleton and offline fallback. Definitions and examples follow the chosen UI
   locale: English first for `en`, Chinese first for the Chinese locales,
   regardless of which language was searched.

## What it demonstrates

- **Search → generation.** Any term opens an entry written on the spot, with the
  typed word visible immediately and a skeleton underneath.
- **Autocomplete.** Prefix suggestions from the bundled dictionary (English,
  frequency-ranked) and HSK words (Chinese), keyboard navigable.
- **Loading states.** The headword appears before the request finishes; a
  structured skeleton covers the extras pass.
- **Core first, extras second.** Senses and examples render in ~4 s; collocations,
  synonyms, antonyms, phrases and the learner tip follow behind them.
- **Every word is a door.** Click any content word inside an example, or any chip
  (synonym, collocation, family word), and a new entry is generated for it.
- **Chinese and English.** Han queries produce pinyin, Chinese senses and paired
  examples; Latin queries produce the English entry.
- **Offline mode is a fallback, not a second product.** With the toggle on, the
  bundled dictionary is shown and labelled `offline copy`; missing words explain
  that generation is off.
- **More examples, per sense.** Every sense has its own button. It asks for three
  sentences of 12-20 words (16-30 characters for Chinese), longer than that
  sense's existing ones and in new situations. Additions persist with the cached
  entry and stay attached to the sense they were generated for.
- **Provenance and cost are visible.** Model, core/extras timings, confidence,
  cache hits, and a regenerate action live in the footer.

## Not in the prototype

- Streaming tokens (two phases are used instead)
- Secure key storage (the server holds the key)
- Persistence beyond the server cache and localStorage recents
- The reuse index is limited to the prototype's own cache

## Migration into the app

1. Entry route renders the generated document directly; the static entry becomes
   the offline branch only.
2. Word links in examples and chips navigate to generation.
3. Existing cache, secure storage, insights and report queue are reused as-is.
4. Onboarding keeps the provider test, with offline mode available after.
