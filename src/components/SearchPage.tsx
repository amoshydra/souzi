import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Loader2, Search, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import {
  hydrateAiProvider,
  loadAiProvider,
  type AiProviderConfig,
} from "../lib/ai-provider";
import {
  listAiHistory,
  listRecentLookups,
  removeRecentEntry,
} from "../lib/db";
import {
  loadSuggestionIndex,
  resolveLookupSuggestion,
  suggestSpellings,
  suggestTerms,
  type SuggestionIndex,
} from "../lib/suggestions";

const HAN = /[\u3400-\u9fff]/;

type RecentRow = {
  term: string;
  direction: "en" | "zh";
  headword: string;
  pinyin?: string;
  phonetic?: string;
  gloss?: string;
  viewedAt: number;
};

export function SearchPage({
  onOpenLookup,
  onAbout,
  onOpenSettings,
  onToast,
}: {
  onOpenLookup: (term: string) => void;
  onAbout: () => void;
  onOpenSettings: () => void;
  onToast: (message: string, tone?: "default" | "error") => void;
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
  const [recent, setRecent] = useState<RecentRow[]>([]);
  const [suggestions, setSuggestions] = useState<SuggestionIndex | null>(null);
  const [aiProvider, setAiProvider] = useState<AiProviderConfig | null>(() =>
    loadAiProvider(),
  );
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void hydrateAiProvider().then(() => setAiProvider(loadAiProvider()));
  }, []);

  useEffect(() => {
    let active = true;
    void loadSuggestionIndex()
      .then((next) => {
        if (active) setSuggestions(next);
      })
      .catch(() => {
        // Suggestions are optional; direct lookup still works.
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([listRecentLookups(), listAiHistory()]).then(([lookups, ai]) => {
      if (!active) return;
      const rows: RecentRow[] = lookups.map((item) => ({
        term: item.term,
        direction: item.direction,
        headword: item.headword,
        pinyin: item.pinyin,
        phonetic: item.phonetic,
        gloss: item.gloss,
        viewedAt: item.viewedAt,
      }));
      const seen = new Set(rows.map((row) => row.term));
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
    try {
      sessionStorage.setItem("souzi-query", query);
    } catch {
      // Session storage can be unavailable in private modes.
    }
  }, [query]);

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

  const trimmedQuery = query.trim();
  const hasQuery = trimmedQuery.length > 0;
  const isHanQuery = HAN.test(trimmedQuery);
  const suggestionsForQuery = useMemo(
    () =>
      suggestions && trimmedQuery
        ? suggestTerms(suggestions, trimmedQuery, 6)
        : [],
    [suggestions, trimmedQuery],
  );
  const spellingForQuery = useMemo(
    () =>
      suggestions && trimmedQuery && !isHanQuery && suggestionsForQuery.length === 0
        ? suggestSpellings(suggestions, trimmedQuery, 3)
        : [],
    [suggestions, trimmedQuery, isHanQuery, suggestionsForQuery.length],
  );
  const lookupTerm = resolveLookupSuggestion(suggestions, trimmedQuery);
  const examples = suggestions?.examples ?? [];

  const openTerm = (term: string) => {
    const next = resolveLookupSuggestion(suggestions, term);
    if (!next) return;
    onOpenLookup(next);
  };

  const setExample = (value: string) => {
    setQuery(value);
    inputRef.current?.focus();
  };

  const handleRemoveRecent = async (row: RecentRow) => {
    try {
      await removeRecentEntry(row);
      const removed = (value: string) => {
        const normalized = value.trim().toLowerCase();
        return (
          normalized === row.term.trim().toLowerCase() ||
          normalized === row.headword.trim().toLowerCase()
        );
      };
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

  return (
    <div className="page search-page">
      <h1 className="sr-only">{t("search.title")}</h1>
      <div className={`search-area ${hasQuery ? "search-area-compact" : ""}`}>
        <div className="search-wrap">
          {!suggestions && hasQuery ? (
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
              if (event.nativeEvent.isComposing) return;
              const term = event.currentTarget.value.trim();
              if (!term) return;
              event.preventDefault();
              openTerm(term);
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
        <section className="results-section" aria-labelledby="search-results-title">
          <h2 id="search-results-title" className="sr-only">
            {t("a11y.searchResults")}
          </h2>
          <button
            type="button"
            className="result-card lookup-result"
            onClick={() => openTerm(lookupTerm)}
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

          {suggestionsForQuery.length > 0 && (
            <div className="spelling-hint" role="status">
              <span className="spelling-label">{t("search.suggestions")}</span>
              <span className="spelling-options">
                {suggestionsForQuery.map((suggestion) => (
                  <button
                    type="button"
                    className="hint-chip"
                    key={suggestion}
                    onClick={() => openTerm(suggestion)}
                    lang={HAN.test(suggestion) ? "zh" : "en"}
                  >
                    {suggestion}
                  </button>
                ))}
              </span>
            </div>
          )}

          {spellingForQuery.length > 0 && (
            <div className="spelling-hint" role="status">
              <span className="spelling-label">{t("search.didYouMean")}</span>
              <span className="spelling-options">
                {spellingForQuery.map((suggestion) => (
                  <button
                    type="button"
                    className="hint-chip"
                    key={suggestion}
                    onClick={() => openTerm(suggestion)}
                  >
                    {suggestion}
                  </button>
                ))}
              </span>
            </div>
          )}
        </section>
      ) : (
        <div className="home-sections">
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
                      onClick={() => openTerm(row.term)}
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
