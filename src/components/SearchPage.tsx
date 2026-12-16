import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronRight, Loader2, Search, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import type {
  EnglishCoreStatus,
  EnglishEntry,
  EnglishHistoryWord,
  EnglishMatchKind,
  EnglishSearchCandidate,
  EnglishSearchIndex,
  Entry,
  HistoryWord,
  MatchKind,
  SearchIndex,
} from "../types";
import {
  getEnglishEntriesByIds,
  getEntriesByIds,
  listAiHistory,
  listEnglishHistory,
  listHistory,
  listRecentLookups,
  removeAiHistory,
  removeRecentLookup,
  removeEnglishHistory,
  removeHistory,
} from "../lib/db";
import {
  hydrateAiProvider,
  loadAiProvider,
  type AiProviderConfig,
} from "../lib/ai-provider";
import {
  englishFrequency,
  searchEnglishIndex,
  suggestEnglishSpellings,
} from "../lib/english";
import { loadExampleQueries } from "../lib/examples";
import {
  getFullEnglishEntriesByIds,
  searchFullEnglish,
  suggestFullEnglishSpellings,
} from "../lib/full-english";
import { formatCount } from "../lib/format";
import { lemmaCandidates } from "../lib/lemma";
import { searchIndex, suggestPinyinSpellings } from "../lib/search";
import { EnglishResultCard } from "./EnglishResultCard";
import { ResultCard } from "./ResultCard";

type ChineseHit = {
  entry: Entry;
  match: MatchKind;
  rank: number;
};

type EnglishHit = {
  entry: EnglishEntry;
  match: EnglishMatchKind;
  rank: number;
};

type RecentRow = {
  term: string;
  direction: "en" | "zh";
  headword: string;
  pinyin?: string;
  phonetic?: string;
  gloss?: string;
  localId?: number;
  viewedAt: number;
};

const HAN = /[\u3400-\u9fff]/;
const TONE_MARK = /[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜü]/i;
const NUMERIC_PINYIN = /^[a-zü:\s]+[1-5][a-zü:\s1-5]*$/i;

/**
 * What Enter should open for a typed query, and whether that query is already
 * answered by a local result. "Completes" is true for an exact headword or
 * when the typed text is a prefix of the top hit, so a phrase that only
 * matches glosses is not mistaken for a completion.
 */
function typedLookupTarget(
  term: string,
  isHan: boolean,
  englishHits: EnglishHit[],
  chineseHits: ChineseHit[],
): { completes: boolean; target: string } {
  const lower = term.toLocaleLowerCase();
  const exactEnglish = englishHits.find(
    (hit) => hit.entry.word.toLocaleLowerCase() === lower,
  );
  if (exactEnglish) {
    return { completes: true, target: exactEnglish.entry.word };
  }

  const exactChinese = chineseHits.find(
    (hit) => hit.entry.simp === term || hit.entry.trad === term,
  );
  if (exactChinese) {
    return { completes: true, target: exactChinese.entry.simp };
  }

  const topEnglish = englishHits[0]?.entry.word;
  const topChinese = chineseHits[0]?.entry;
  if (
    isHan &&
    topChinese &&
    (topChinese.simp.startsWith(term) || topChinese.trad.startsWith(term))
  ) {
    return { completes: true, target: topChinese.simp };
  }
  if (
    !isHan &&
    topEnglish &&
    topEnglish.toLocaleLowerCase().startsWith(lower)
  ) {
    return { completes: true, target: topEnglish };
  }

  return { completes: false, target: term };
}

export function SearchPage({
  index,
  englishIndex,
  englishStatus,
  fullEnglish,
  onOpenEntry,
  onOpenEnglish,
  onOpenSimp,
  onAbout,
  onToast,
  onOpenSettings,
  onOpenLookup,
  homePrompt,
}: {
  index: SearchIndex | null;
  englishIndex: EnglishSearchIndex | null;
  englishStatus: EnglishCoreStatus;
  fullEnglish: boolean;
  onOpenEntry: (id: number) => void;
  onOpenEnglish: (id: number) => void;
  onOpenSimp: (simp: string) => void;
  onAbout: () => void;
  onToast: (message: string, tone?: "default" | "error") => void;
  onOpenSettings?: () => void;
  onOpenLookup?: (term: string) => void;
  homePrompt?: ReactNode;
}) {
  const { t } = useTranslation();
  useDocumentTitle();
  const [query, setQuery] = useState(() => {
    try {
      return sessionStorage.getItem("souzi-query") ?? "";
    } catch {
      return "";
    }
  });
  const [chineseHits, setChineseHits] = useState<ChineseHit[]>([]);
  const [englishHits, setEnglishHits] = useState<EnglishHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [settledQuery, setSettledQuery] = useState("");
  const [showSearchSpinner, setShowSearchSpinner] = useState(false);
  const [recent, setRecent] = useState<RecentRow[]>([]);
  const [examples, setExamples] = useState<string[]>([]);
  const [aiProvider, setAiProvider] = useState<AiProviderConfig | null>(() => loadAiProvider());

  useEffect(() => {
    void hydrateAiProvider().then(() => setAiProvider(loadAiProvider()));
  }, []);
  const [spellingSuggestion, setSpellingSuggestion] = useState<{
    query: string;
    words: string[];
  }>({ query: "", words: [] });
  const [announcement, setAnnouncement] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const tokenRef = useRef(0);

  const trimmedQuery = query.trim();
  const hasQuery = trimmedQuery.length > 0;
  const isHanQuery = HAN.test(trimmedQuery);
  const isPinyinHint =
    TONE_MARK.test(trimmedQuery) || NUMERIC_PINYIN.test(trimmedQuery);
  const isLatinQuery = hasQuery && !isHanQuery && !isPinyinHint;
  const total = chineseHits.length + englishHits.length;
  const spellingSuggestions =
    spellingSuggestion.query === trimmedQuery ? spellingSuggestion.words : [];

  useEffect(() => {
    if (!hasQuery || searching) {
      setAnnouncement("");
      return;
    }
    setAnnouncement(
      total === 0
        ? t("search.noResultsFor", { query: trimmedQuery })
        : t("search.resultsFor", { count: total, query: trimmedQuery }),
    );
  }, [hasQuery, searching, total, trimmedQuery, t]);

  useEffect(() => {
    try {
      sessionStorage.setItem("souzi-query", query);
    } catch {
      // Session storage can be unavailable in private modes.
    }
  }, [query]);

  useEffect(() => {
    const timer = window.setTimeout(() => setSettledQuery(query.trim()), 450);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    if (!searching) {
      setShowSearchSpinner(false);
      return;
    }
    const timer = window.setTimeout(() => setShowSearchSpinner(true), 250);
  return () => window.clearTimeout(timer);
  }, [searching]);

  useEffect(() => {
    let active = true;
    setExamples([]);
    void loadExampleQueries(index, englishIndex).then((next) => {
      if (active) setExamples(next);
    });
    return () => {
      active = false;
    };
  }, [index, englishIndex]);

  useEffect(() => {
    let active = true;
    Promise.all([
      listRecentLookups(),
      listHistory(),
      listEnglishHistory(),
      listAiHistory(),
    ]).then(([lookups, zh, en, ai]) => {
      if (!active) return;
      const rows: RecentRow[] = lookups.map((item) => ({
        term: item.term,
        direction: item.direction,
        headword: item.headword,
        pinyin: item.pinyin,
        phonetic: item.phonetic,
        gloss: item.gloss,
        localId: item.localId,
        viewedAt: item.viewedAt,
      }));
      const seen = new Set(rows.map((row) => row.term));
      for (const item of zh) {
        const term = item.simp;
        if (seen.has(term)) continue;
        seen.add(term);
        rows.push({
          term,
          direction: "zh",
          headword: item.simp,
          pinyin: item.pinyin,
          gloss: item.definitions[0],
          viewedAt: item.viewedAt,
        });
      }
      for (const item of en) {
        const term = item.word.toLowerCase();
        if (seen.has(term)) continue;
        seen.add(term);
        rows.push({
          term,
          direction: "en",
          headword: item.word,
          phonetic: item.phonetic,
          gloss: item.translations[0],
          localId: item.id,
          viewedAt: item.viewedAt,
        });
      }
      for (const item of ai) {
        const term = item.term.trim().toLowerCase();
        if (seen.has(term)) continue;
        seen.add(term);
        rows.push({
          term,
          direction: item.direction,
          headword: item.headword,
          viewedAt: item.viewedAt,
        });
      }
      setRecent(rows.sort((a, b) => b.viewedAt - a.viewedAt).slice(0, 8));
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      event.preventDefault();
      inputRef.current?.focus();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed || (!index && !englishIndex && !fullEnglish)) {
      setChineseHits([]);
      setEnglishHits([]);
      setSpellingSuggestion({ query: "", words: [] });
      setSearching(false);
      return;
    }

    const token = ++tokenRef.current;
    setSearching(true);

    const timer = window.setTimeout(async () => {
      const han = HAN.test(trimmed);
      const pinyinHint =
        TONE_MARK.test(trimmed) || NUMERIC_PINYIN.test(trimmed);
      const chineseOnly = han || pinyinHint;
      const chineseCandidates = index ? searchIndex(index, trimmed) : [];
      const useFullEnglish = fullEnglish && !han;
      let englishCandidates: EnglishSearchCandidate[] = [];
      if (han) {
        // Chinese query: reverse lookup in the bundled core's Chinese glosses.
        if (englishIndex) {
          englishCandidates = searchEnglishIndex(englishIndex, trimmed);
        }
      } else if (!pinyinHint) {
        englishCandidates = useFullEnglish
          ? await searchFullEnglish(trimmed).catch(() => [])
          : englishIndex
            ? searchEnglishIndex(englishIndex, trimmed)
            : [];
      }

      const [chineseEntries, englishEntries] = await Promise.all([
        getEntriesByIds(chineseCandidates.map((candidate) => candidate.id)),
        englishCandidates.length > 0
          ? useFullEnglish
            ? getFullEnglishEntriesByIds(
                englishCandidates.map((candidate) => candidate.id),
              )
            : getEnglishEntriesByIds(
                englishCandidates.map((candidate) => candidate.id),
              )
          : Promise.resolve([]),
      ]);
      if (token !== tokenRef.current) return;

      const hasStrongEnglishMatch = englishCandidates.some(
        (candidate) =>
          candidate.match === "word" || candidate.match === "variant",
      );
      const hasStrongPinyinMatch = chineseCandidates.some(
        (candidate) => candidate.match === "pinyin",
      );
      const suggestions = new Set<string>();
      if (!hasStrongEnglishMatch && !hasStrongPinyinMatch) {
        if (!chineseOnly) {
          if (fullEnglish) {
            for (const suggestion of await suggestFullEnglishSpellings(
              trimmed,
            )) {
              suggestions.add(suggestion);
            }
          } else if (englishIndex) {
            for (const suggestion of suggestEnglishSpellings(
              englishIndex,
              trimmed,
            )) {
              suggestions.add(suggestion);
            }
          }
        }
        if (index) {
          for (const suggestion of suggestPinyinSpellings(index, trimmed, 2)) {
            suggestions.add(suggestion);
          }
        }
      }
      setSpellingSuggestion({
        query: trimmed,
        words: [...suggestions].slice(0, 3),
      });

      const normalizedQuery = trimmed.toLowerCase();
      const queryWords = normalizedQuery.split(/\s+/).filter(Boolean);
      const definitionText = (entry: Entry) =>
        entry.definitions.join(" ").toLowerCase().replace(/\s+/g, " ");
      const phraseBoost = (entry: Entry): number => {
        const first = entry.definitions[0]?.toLowerCase().trim();
        const definitions = entry.definitions.map((definition) =>
          definition.toLowerCase().trim(),
        );
        if (first === normalizedQuery) return -1;
        if (definitions.some((definition) => definition === normalizedQuery)) {
          return -0.5;
        }
        if (
          queryWords.length > 1 &&
          definitions.some((definition) =>
            definition.includes(normalizedQuery),
          )
        ) {
          return -0.25;
        }
        return 0;
      };
      const matchesEveryWord = (entry: Entry): boolean => {
        const words = new Set(
          definitionText(entry).match(/[a-z][a-z'-]*/g) ?? [],
        );
        return queryWords.every((word) =>
          lemmaCandidates(word).some((candidate) => words.has(candidate)),
        );
      };

      const chineseById = new Map(
        chineseEntries.map((entry) => [entry.id, entry]),
      );
      let nextChinese = chineseCandidates.flatMap((candidate) => {
        const entry = chineseById.get(candidate.id);
        return entry
          ? [
              {
                entry,
                match: candidate.match,
                rank: candidate.rank + phraseBoost(entry),
              },
            ]
          : [];
      });

      // A multi-word lookup is usually a phrase. If any entries match every
      // word, keep those and drop entries that only match one term.
      if (!chineseOnly && queryWords.length > 1) {
        const phraseMatches = nextChinese.filter((hit) =>
          matchesEveryWord(hit.entry),
        );
        if (phraseMatches.length > 0) {
          nextChinese = phraseMatches;
        }
      }

      nextChinese.sort((a, b) => {
        const lengthA = a.rank >= 2 ? a.entry.simp.length : 0;
        const lengthB = b.rank >= 2 ? b.entry.simp.length : 0;
        return (
          a.rank - b.rank ||
          lengthA - lengthB ||
          (a.entry.frequency ?? 1e9) - (b.entry.frequency ?? 1e9) ||
          (a.entry.hsk ?? 99) - (b.entry.hsk ?? 99) ||
          a.entry.simp.length - b.entry.simp.length ||
          a.entry.id - b.entry.id
        );
      });

      const englishById = new Map(
        englishEntries.map((entry) => [entry.id, entry]),
      );
      const nextEnglish = englishCandidates.flatMap((candidate) => {
        const entry = englishById.get(candidate.id);
        return entry
          ? [{ entry, match: candidate.match, rank: candidate.rank }]
          : [];
      });

      nextEnglish.sort(
        (a, b) =>
          a.rank - b.rank ||
          englishFrequency(a.entry) - englishFrequency(b.entry) ||
          a.entry.word.length - b.entry.word.length ||
          a.entry.id - b.entry.id,
      );

      setChineseHits(nextChinese.slice(0, chineseOnly ? 40 : 12));
      setEnglishHits(nextEnglish.slice(0, 10));
      setSearching(false);
    }, 120);

    return () => window.clearTimeout(timer);
  }, [query, index, englishIndex, fullEnglish]);

  const setExample = (value: string) => {
    setQuery(value);
    inputRef.current?.focus();
  };

  const handleRemoveRecent = async (row: RecentRow) => {
    try {
      // A recent row is merged from lookups, language history and AI history.
      // The stored keys can differ from the displayed term (for example an
      // inflected lookup like "ran" backed by the history entry "run"), so
      // clear every candidate key across all three stores.
      const keys = new Set<string>([row.term]);
      const headword = row.headword.trim();
      if (headword) keys.add(headword);
      if (row.direction === "en") {
        for (const key of [...keys]) keys.add(key.trim().toLowerCase());
      }
      const allKeys = [...keys];
      await Promise.all([
        ...allKeys.map((term) => removeRecentLookup(term)),
        ...allKeys.map((term) => removeAiHistory(term)),
        ...allKeys.map((term) =>
          row.direction === "zh"
            ? removeHistory(term)
            : removeEnglishHistory(term),
        ),
      ]);
      const removed = (value: string) =>
        keys.has(value) ||
        (row.direction === "en" && keys.has(value.trim().toLowerCase()));
      setRecent((current) =>
        current.filter(
          (item) => !removed(item.term) && !removed(item.headword),
        ),
      );
      onToast(t("search.removedRecent"));
    } catch {
      onToast(t("search.removeRecentError"), "error");
    }
  };

  const englishLoading = isLatinQuery && englishStatus === "loading";
  const englishError = isLatinQuery && englishStatus === "error";
  const englishMissing = isLatinQuery && englishStatus === "idle";
  const chineseMissing = hasQuery && !index && !isLatinQuery;

  const showLanguageGroups = englishHits.length > 0 && chineseHits.length > 0;
  const typedMatch = typedLookupTarget(
    trimmedQuery,
    isHanQuery,
    englishHits,
    chineseHits,
  );
  const showLookupRow =
    Boolean(aiProvider) &&
    !searching &&
    settledQuery === trimmedQuery &&
    trimmedQuery.length >= 2 &&
    // Zero results, or results that only match words inside the query rather
    // than completing it. A pinyin query with hits is treated as answered.
    (total === 0 ||
      (!typedMatch.completes && !(isPinyinHint && total > 0)));

  const englishResults =
    englishHits.length > 0 ? (
      <section className="result-group" aria-label={t("search.englishGroup")}>
        {showLanguageGroups && (
          <h2 className="result-group-head">
            <span>{t("search.englishGroup")}</span>
          </h2>
        )}
        <div className="result-list">
          {englishHits.map((hit) => (
            <EnglishResultCard
              key={`en-${hit.entry.id}`}
              entry={hit.entry}
              onOpen={(id) =>
                aiProvider
                  ? onOpenLookup?.(hit.entry.word)
                  : onOpenEnglish(id)
              }
            />
          ))}
        </div>
      </section>
    ) : null;

  const chineseResults =
    chineseHits.length > 0 ? (
      <section className="result-group" aria-label={t("search.chineseGroup")}>
        {showLanguageGroups && (
          <h2 className="result-group-head">
            <span>{t("search.chineseGroup")}</span>
          </h2>
        )}
        <div className="result-list">
          {chineseHits.map((hit) => (
            <ResultCard
              key={`zh-${hit.entry.id}`}
              entry={hit.entry}
              onOpen={(id) =>
                aiProvider
                  ? onOpenLookup?.(hit.entry.simp)
                  : onOpenEntry(id)
              }
            />
          ))}
        </div>
      </section>
    ) : null;

  return (
    <div className="page search-page">
      <h1 className="sr-only">{t("search.title")}</h1>
      <div className={`search-area ${hasQuery ? "search-area-compact" : ""}`}>
        <div className="search-wrap">
          {showSearchSpinner ? (
            <Loader2
              className="search-icon search-spinner spin"
              size={21}
              aria-hidden="true"
            />
          ) : (
            <Search className="search-icon" size={21} aria-hidden="true" />
          )}
          <input
            ref={inputRef}
            id="dictionary-search"
            name="q"
            className="search-input"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              const term = event.currentTarget.value.trim();
              if (!term) return;
              const lower = term.toLocaleLowerCase();
              const exactEnglish = englishHits.find(
                (hit) => hit.entry.word.toLocaleLowerCase() === lower,
              );
              const exactChinese = chineseHits.find(
                (hit) => hit.entry.simp === term || hit.entry.trad === term,
              );
              if (aiProvider) {
                event.preventDefault();
                // Enter looks up the typed text unless a local result already
                // completes it. The lookup row uses the same rule.
                const { target } = typedLookupTarget(
                  term,
                  isHanQuery,
                  englishHits,
                  chineseHits,
                );
                onOpenLookup?.(target);
              } else if (exactChinese) {
                event.preventDefault();
                onOpenEntry(exactChinese.entry.id);
              } else if (exactEnglish) {
                event.preventDefault();
                onOpenEnglish(exactEnglish.entry.id);
              } else if (isHanQuery && chineseHits[0]) {
                event.preventDefault();
                onOpenEntry(chineseHits[0].entry.id);
              } else if (englishHits[0]) {
                event.preventDefault();
                onOpenEnglish(englishHits[0].entry.id);
              }
            }}
            placeholder={t("search.placeholder")}
            aria-label={t("search.ariaLabel")}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            type="search"
          />
          {query && (
            <button
              type="button"
              className="search-clear"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
              aria-label={t("search.clear")}
            >
              <X size={18} aria-hidden="true" />
            </button>
          )}
        </div>

        {!hasQuery && examples.length > 0 && (
          <div className="search-hint">
            <span className="hint-label">{t("search.try")}</span>
            {examples.map((example) => (
              <button
                type="button"
                className="hint-chip"
                key={example}
                onClick={() => setExample(example)}
                lang={HAN.test(example) ? "zh" : "en"}
              >
                {example}
              </button>
            ))}
          </div>
        )}
      </div>

      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {announcement}
      </p>

      {!aiProvider && (
        <div className="ai-banner" role="status">
          <div>
            <strong>{t("ai.bannerTitle")}</strong>
            <p>{t("ai.bannerBody")}</p>
          </div>
          <button
            type="button"
            className="button button-secondary button-small"
            onClick={onOpenSettings}
          >
            {t("ai.openSettings")}
          </button>
        </div>
      )}

      {hasQuery ? (
        <section
          className="results-section"
          aria-labelledby="search-results-title"
          aria-busy={searching}
        >
          <h2 id="search-results-title" className="sr-only">
            {t("a11y.searchResults")}
          </h2>

          {englishLoading && (
            <div className="english-note">
              <Loader2 size={15} className="spin" aria-hidden="true" />
              {t("search.openingEnglish")}
            </div>
          )}

          {englishError && (
            <div className="english-note english-note-error" role="alert">
              {t("search.englishLoadError")}
            </div>
          )}

          {englishMissing && (
            <div className="english-note">{t("search.englishNotInstalled")}</div>
          )}

          {chineseMissing && (
            <div className="english-note">
              {t("search.chineseNotInstalled")}
            </div>
          )}

          {!searching && spellingSuggestions.length > 0 && (
            <div className="spelling-hint" role="status">
              <span className="spelling-label">
                {total === 0
                  ? t("search.noExactMatch")
                  : t("search.didYouMean")}
              </span>
              <span className="spelling-options">
                {spellingSuggestions.map((suggestion) => (
                  <button
                    type="button"
                    className="hint-chip"
                    key={suggestion}
                    onClick={() => setExample(suggestion)}
                    lang={HAN.test(suggestion) ? "zh" : "en"}
                  >
                    {suggestion}
                  </button>
                ))}
              </span>
            </div>
          )}

          {showLookupRow && (
              <button
                type="button"
                className="result-card lookup-result"
                onClick={() => onOpenLookup?.(trimmedQuery)}
                aria-label={t("search.openLookupAria", { term: trimmedQuery })}
              >
                <span className="result-card-main">
                  <span className="result-card-top">
                    <span
                      className={isHanQuery ? "hanzi result-hanzi" : "en-word"}
                      lang={isHanQuery ? "zh-Hans" : "en"}
                    >
                      {trimmedQuery}
                    </span>
                  </span>
                  <span className="gloss">{t("search.lookupHint")}</span>
                </span>
                <ChevronRight
                  className="result-chevron"
                  size={20}
                  aria-hidden="true"
                />
              </button>
            )}

          {!searching &&
            !showLookupRow &&
            total === 0 &&
            spellingSuggestions.length === 0 && (
            <div className="empty-card">
              <div className="empty-icon">
                <Search size={22} aria-hidden="true" />
              </div>
              <h2>
                {englishLoading
                  ? t("search.openingEnglishTitle")
                  : t("search.emptyTitle")}
              </h2>
              <p>
                {englishLoading
                  ? t("search.openingEnglishBody")
                  : t("search.emptyBody")}
              </p>
              {!englishLoading && examples.length > 0 && (
                <div className="empty-examples">
                  {examples.map((example) => (
                    <button
                      type="button"
                      className="hint-chip"
                      key={example}
                      onClick={() => setExample(example)}
                      lang={HAN.test(example) ? "zh" : "en"}
                    >
                      {example}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {isHanQuery ? (
            <>
              {chineseResults}
              {englishResults}
            </>
          ) : (
            <>
              {englishResults}
              {chineseResults}
            </>
          )}
        </section>
      ) : (
        <div className="home-sections">
          {homePrompt}
          {recent.length > 0 && (
            <section className="home-section">
              <div className="section-head">
                <div>
                  <h2 className="section-title">{t("search.recentWords")}</h2>
                </div>
              </div>
              <div className="history-list">
                {recent.map((row) => (
                  <div className="history-item" key={row.term}>
                    <button
                      type="button"
                      className="history-main"
                      onClick={() => {
                        if (aiProvider) {
                          onOpenLookup?.(row.term);
                        } else if (row.direction === "zh") {
                          onOpenSimp(row.term);
                        } else if (row.localId) {
                          onOpenEnglish(row.localId);
                        } else {
                          onOpenLookup?.(row.term);
                        }
                      }}
                    >
                      {row.direction === "zh" ? (
                        <>
                          <span className="hanzi history-hanzi" lang="zh-Hans">
                            {row.headword}
                          </span>
                          <span className="history-copy">
                            <span className="pinyin" lang="zh-Latn">
                              {row.pinyin ?? ""}
                            </span>
                            <span className="history-gloss" lang="en">
                              {row.gloss ?? t("common.viewEntry")}
                            </span>
                          </span>
                        </>
                      ) : (
                        <>
                          <span className="en-word history-en-word" lang="en">
                            {row.headword}
                          </span>
                          <span className="history-copy">
                            {row.phonetic && (
                              <span className="en-phonetic" lang="en">
                                /{row.phonetic}/
                              </span>
                            )}
                            <span className="history-gloss" lang="zh">
                              {row.gloss ?? t("common.viewEntry")}
                            </span>
                          </span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      className="history-remove"
                      onClick={() => void handleRemoveRecent(row)}
                      aria-label={t("a11y.removeRecent", { word: row.headword })}
                    >
                      <X size={15} aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          <div className="home-footer">
            <button type="button" className="text-link" onClick={onAbout}>
              {t("search.about")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
