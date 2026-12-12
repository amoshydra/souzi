import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, Copy, Loader2, RefreshCw, Star, Volume2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  hydrateAiProvider,
  isCorsFailure,
  loadAiProvider,
  type AiDirection,
  type AiEntry,
  type AiMeta,
  type AiProviderConfig,
} from "../lib/ai-provider";
import {
  addMoreExamples,
  cachedEntry,
  generateEntry,
  regenerateEntry,
  reportEntry,
} from "../lib/ai-entry-service";
import {
  addEnglishHistory,
  addHistory,
  getDB,
  getEnglishEntryByWord,
  getEntryBySimp,
  isFavorite,
  toggleEnglishFavorite,
  toggleFavorite,
  type ReusedExample,
} from "../lib/db";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import { speakChinese, speakEnglish } from "../lib/speech";

const STOPWORDS = new Set(
  "a an the and or but if then than that this these those of to in on at by for with from as is are was were be been being do does did have has had will would can could should may might must not no nor so very too also just only out up down over under again more most some any all each every other such own same both few many much i you he she it we they me him her us them my your his its our their".split(
    " ",
  ),
);
const HAN = /[\u3400-\u9fff]/;

function isHan(value: string): boolean {
  return HAN.test(value);
}

function highlightWord(term: string, part: string): boolean {
  const target = term.toLowerCase();
  const lower = part.toLowerCase();
  return (
    lower === target ||
    lower === `${target}s` ||
    lower === `${target}ed` ||
    lower === `${target}ing`
  );
}

function entryTitle(term: string): string {
  return term;
}

export function LookupView({
  term,
  onBack,
  onOpenLookup,
  onOpenSettings,
  onSearchOffline,
  onSavedChange,
  onToast,
}: {
  term: string;
  onBack: () => void;
  onOpenLookup: (term: string) => void;
  onOpenSettings: () => void;
  onSearchOffline: (term: string) => void;
  onSavedChange?: () => void;
  onToast: (message: string, tone?: "default" | "error") => void;
}) {
  const { t, i18n } = useTranslation();
  useDocumentTitle(entryTitle(term));
  const direction: AiDirection = isHan(term) ? "zh" : "en";
  const zhLocale = i18n.language.startsWith("zh");

  const [provider, setProvider] = useState<AiProviderConfig | null>(() => loadAiProvider());
  const [entry, setEntry] = useState<AiEntry | null>(null);
  const [meta, setMeta] = useState<AiMeta | null>(null);
  const [reused, setReused] = useState<ReusedExample[]>([]);
  const [extrasLoading, setExtrasLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [moreBusy, setMoreBusy] = useState<number | null>(null);
  const [status, setStatus] = useState("");
  const [saved, setSaved] = useState(false);
  const [canSave, setCanSave] = useState(false);

  useEffect(() => {
    let active = true;
    const run = async () => {
      await hydrateAiProvider();
      const config = loadAiProvider();
      if (!active) return;
      setProvider(config);
      setError(null);
      setStatus(t("ai.generating"));
      const cached = await cachedEntry(term, direction);
      if (cached && active) {
        setEntry(cached.entry);
        setMeta(cached.meta);
        setReused(cached.reused);
        setLoaded(true);
        setStatus(t("ai.savedCopy"));
      }
      if (!config) {
        setLoaded(true);
        return;
      }
      try {
        if (!cached) setExtrasLoading(true);
        const result = await generateEntry(
          config,
          term,
          (phase, next) => {
            if (!active) return;
            setEntry(next);
            if (phase === "core") setExtrasLoading(true);
            if (phase === "extras") setExtrasLoading(false);
          },
          direction,
        );
        if (!active) return;
        setEntry(result.entry);
        setMeta(result.meta);
        setReused(result.reused);
        setStatus(t("ai.generated"));
      } catch (caught) {
        if (!active) return;
        setStatus(t("ai.failed"));
        setError(
          isCorsFailure(caught)
            ? t("ai.corsError")
            : caught instanceof Error
              ? caught.message
              : String(caught),
        );
      } finally {
        if (active) {
          setLoaded(true);
          setExtrasLoading(false);
        }
      }
    };
    void run();
    return () => {
      active = false;
    };
  }, [term, direction, t]);

  useEffect(() => {
    let active = true;
    const check = async () => {
      if (isHan(term)) {
        const local = await getEntryBySimp(term);
        if (!active || !local) return;
        setCanSave(true);
        setSaved(await isFavorite(local.simp));
      } else {
        const local = await getEnglishEntryByWord(term);
        if (!active || !local) return;
        setCanSave(true);
        const db = await getDB();
        setSaved(Boolean(await db.get("englishFavorites", local.word.toLowerCase())));
      }
    };
    void check();
    return () => {
      active = false;
    };
  }, [term]);

  useEffect(() => {
    if (!entry) return;
    const remember = async () => {
      if (isHan(term)) {
        const local = await getEntryBySimp(term);
        if (local) await addHistory(local);
      } else {
        const local = await getEnglishEntryByWord(term);
        if (local) await addEnglishHistory(local);
      }
    };
    void remember();
  }, [entry, term]);

  const toggleSave = async () => {
    if (isHan(term)) {
      const local = await getEntryBySimp(term);
      if (!local) return onToast(t("toast.wordNotFound"), "error");
      const next = await toggleFavorite(local);
      setSaved(next);
      onToast(next ? t("entry.saved") : t("entry.save"));
      onSavedChange?.();
    } else {
      const local = await getEnglishEntryByWord(term);
      if (!local) return onToast(t("toast.wordNotFound"), "error");
      const next = await toggleEnglishFavorite(local);
      setSaved(next);
      onToast(next ? t("entry.saved") : t("entry.save"));
      onSavedChange?.();
    }
  };

  const primaryLang = zhLocale ? "zh" : "en";
  const secondaryLang = primaryLang === "en" ? "zh" : "en";
  const entryLatin = !isHan(entry?.headword ?? term);

  const renderEnglish = useCallback(
    (text: string) => {
      const target = (entry?.headword ?? term).toLowerCase();
      return String(text ?? "")
        .split(/([A-Za-z][A-Za-z'-]*)/)
        .map((part, index) => {
          if (!/^[A-Za-z][A-Za-z'-]*$/.test(part)) return part;
          const lower = part.toLowerCase();
          if (highlightWord(target, part)) {
            return (
              <mark className="example-target" key={index}>
                {part}
              </mark>
            );
          }
          if (part.length < 3 || STOPWORDS.has(lower)) return part;
          return (
            <span
              className="lookup-word"
              key={index}
              onClick={() => onOpenLookup(lower)}
            >
              {part}
            </span>
          );
        });
    },
    [entry?.headword, term, onOpenLookup],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onBack();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onBack]);

  const speak = async () => {
    const text = entry?.headword ?? term;
    try {
      const result = isHan(text)
        ? await speakChinese(text)
        : await speakEnglish(text);
      if (!result.ok) onToast(t("errors.speechFailed"), "error");
    } catch {
      onToast(t("errors.speechFailed"), "error");
    }
  };

  const copy = async () => {
    const text = entry?.headword ?? term;
    try {
      await navigator.clipboard.writeText(text);
      onToast(t("entry.copied"));
    } catch {
      onToast(t("entry.copyFailed"), "error");
    }
  };

  const regenerate = async () => {
    if (!provider) return;
    setError(null);
    try {
      const result = await regenerateEntry(provider, term, undefined, direction);
      setEntry(result.entry);
      setMeta(result.meta);
      setReused(result.reused);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  };

  const more = async (senseIndex: number) => {
    if (!provider) return;
    setMoreBusy(senseIndex);
    try {
      await addMoreExamples(provider, term, direction, senseIndex);
      const refreshed = await cachedEntry(term, direction);
      if (refreshed) {
        setEntry({ ...refreshed.entry });
        setMeta(refreshed.meta);
        setReused(refreshed.reused);
      }
    } catch (caught) {
      onToast(caught instanceof Error ? caught.message : String(caught), "error");
    } finally {
      setMoreBusy(null);
    }
  };

  const report = async () => {
    if (!entry) return;
    await reportEntry(term, entry, meta?.model ?? "", "user flagged");
    onToast(t("ai.reported"));
  };

  const wordClass = useMemo(() => {
    const headword = entry?.headword ?? term;
    if (isHan(headword)) {
      if (headword.length > 8) return "entry-hanzi entry-hanzi-long";
      if (headword.length > 4) return "entry-hanzi entry-hanzi-medium";
      return "entry-hanzi";
    }
    if (headword.length > 24) return "entry-word entry-word-long";
    if (headword.length > 14) return "entry-word entry-word-medium";
    return "entry-word";
  }, [entry?.headword, term]);

  return (
    <div className="page entry-page lookup-page" aria-busy={!loaded}>
      <button type="button" className="back-button" onClick={onBack}>
        <ArrowLeft size={18} aria-hidden="true" /> {t("common.back")}
      </button>
      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {status}
      </p>

      <header className="entry-hero">
        <h1 className={wordClass} lang={isHan(term) ? "zh-Hans" : "en"}>
          {entry?.headword ?? term}
        </h1>
        {entry?.pinyin && (
          <div className="entry-meta">
            <span className="entry-pinyin" lang="zh-Latn">{entry.pinyin}</span>
          </div>
        )}
        <div className="lookup-badges">
          <span className={`lookup-badge ${error ? "lookup-badge-low" : "lookup-badge-live"}`}>
            {error
              ? t("ai.failed")
              : entry
                ? t("ai.generated")
                : provider
                  ? t("ai.generating")
                  : t("ai.offline")}
          </span>
          {!provider && entry && (
            <span className="lookup-badge">{t("ai.savedCopy")}</span>
          )}
          {entry && (entry.confidence ?? 1) < 0.4 && (
            <span className="lookup-badge lookup-badge-low">
              {t("ai.mayBeWrong")}
            </span>
          )}
        </div>
        {entry?.caveat && (entry.caveat.zh || entry.caveat.en) && (
          <div className={`lookup-caveat ${(entry.confidence ?? 1) < 0.4 ? "lookup-caveat-warn" : ""}`}>
            <p lang={primaryLang === "en" ? "en" : "zh-Hans"}>
              {primaryLang === "en" ? entry.caveat.en || entry.caveat.zh : entry.caveat.zh || entry.caveat.en}
            </p>
            <p lang={secondaryLang === "en" ? "en" : "zh-Hans"}>
              {secondaryLang === "en" ? entry.caveat.en : entry.caveat.zh}
            </p>
          </div>
        )}
        {entry && (
          <div className="entry-actions lookup-actions">
            {canSave && (
              <button
                type="button"
                className={`button button-secondary entry-action ${saved ? "entry-action-saved" : ""}`}
                aria-pressed={saved}
                aria-label={saved ? t("a11y.savedRemove") : t("a11y.saveWord")}
                onClick={() => void toggleSave()}
              >
                <Star size={18} fill={saved ? "currentColor" : "none"} aria-hidden="true" />
                <span>{saved ? t("entry.saved") : t("entry.save")}</span>
              </button>
            )}
            <button
              type="button"
              className="button button-secondary entry-action"
              onClick={() => void speak()}
            >
              <Volume2 size={18} aria-hidden="true" />
              <span>{t("entry.listen")}</span>
            </button>
            <button
              type="button"
              className="button button-secondary entry-action"
              onClick={() => void copy()}
            >
              <Copy size={18} aria-hidden="true" />
              <span>{t("entry.copy")}</span>
            </button>
          </div>
        )}
      </header>

      {!provider && loaded && !entry && (
        <section className="panel lookup-empty">
          <h2 className="panel-kicker">{t("ai.notConfigured")}</h2>
          <p>{t("ai.bannerBody")}</p>
          <div className="lookup-empty-actions">
            <button
              type="button"
              className="button button-primary"
              onClick={onOpenSettings}
            >
              {t("ai.openSettings")}
            </button>
            <button
              type="button"
              className="button button-secondary"
              onClick={() => onSearchOffline(term)}
            >
              {t("ai.searchOffline")}
            </button>
          </div>
        </section>
      )}

      {provider && !entry && !error && (
        <section className="panel lookup-skeleton" aria-busy="true">
          <div className="skeleton-line skeleton-line-medium" />
          <div className="skeleton-line" />
          <div className="skeleton-line skeleton-line-short" />
          <p className="lookup-status">
            <Loader2 size={15} className="spin" aria-hidden="true" />
            {t("ai.generating")}
          </p>
        </section>
      )}

      {error && (
        <section className="panel lookup-empty" role="alert">
          <p>{error}</p>
          <div className="lookup-empty-actions">
            <button
              type="button"
              className="button button-secondary"
              onClick={() => void regenerate()}
            >
              <RefreshCw size={16} aria-hidden="true" /> {t("ai.retry")}
            </button>
            <button
              type="button"
              className="button button-secondary"
              onClick={() => onSearchOffline(term)}
            >
              {t("ai.searchOffline")}
            </button>
          </div>
        </section>
      )}

      {entry &&
        entry.senses.map((sense, senseIndex) => {
          const mainGloss =
            primaryLang === "en" ? sense.en || sense.zh : sense.zh || sense.en;
          const subGloss =
            primaryLang === "en" ? sense.zh ?? "" : sense.en ?? "";
          return (
            <section
              className="panel lookup-sense"
              key={`${sense.pos}-${senseIndex}`}
            >
              <h2 className="lookup-sense-head">
                {sense.pos && <span className="lookup-pos">{sense.pos}</span>}
                <span
                  className="lookup-gloss"
                  lang={primaryLang === "en" ? "en" : "zh-Hans"}
                >
                  {mainGloss}
                </span>
                {subGloss && (
                  <span
                    className="lookup-gloss-sub"
                    lang={secondaryLang === "en" ? "en" : "zh-Hans"}
                  >
                    {subGloss}
                  </span>
                )}
              </h2>
              <ul className="example-list lookup-examples">
                {(sense.examples ?? []).map((example, exampleIndex) => {
                  const primary =
                    primaryLang === "en" ? example.en : example.zh;
                  const secondary =
                    secondaryLang === "en" ? example.en : example.zh;
                  return (
                    <li className="example-item" key={exampleIndex}>
                      <p
                        className="example-text"
                        lang={primaryLang === "en" ? "en" : "zh-Hans"}
                      >
                        {primaryLang === "en" && entryLatin
                          ? renderEnglish(primary)
                          : primary}
                      </p>
                      <p
                        className="example-translation"
                        lang={secondaryLang === "en" ? "en" : "zh-Hans"}
                      >
                        {secondaryLang === "en" && entryLatin
                          ? renderEnglish(secondary)
                          : secondary}
                      </p>
                      {primaryLang === "en" && (
                        <ExampleWords
                          text={entryLatin ? primary : secondary}
                          onOpenLookup={onOpenLookup}
                        />
                      )}
                    </li>
                  );
                })}
              </ul>
              {provider && (
                <button
                  type="button"
                  className="sense-more lookup-more"
                  onClick={() => void more(senseIndex)}
                  disabled={moreBusy !== null}
                >
                  {moreBusy === senseIndex ? t("ai.adding") : t("ai.more")}
                </button>
              )}
            </section>
          );
        })}

      {entry && extrasLoading && (
        <section className="panel lookup-extra-panel" aria-busy="true">
          <div className="skeleton-line skeleton-line-short" />
          <div className="lookup-chip-skeletons">
            <span className="skeleton-chip" />
            <span className="skeleton-chip" />
            <span className="skeleton-chip" />
          </div>
          <p className="lookup-status">
            <Loader2 size={15} className="spin" aria-hidden="true" />
            {t("ai.extrasPending")}
          </p>
        </section>
      )}

      {entry && !extrasLoading && (
        <Extras entry={entry} onOpenLookup={onOpenLookup} />
      )}

      {reused.length > 0 && (
        <section className="panel">
          <h2 className="panel-kicker">{t("ai.reused")}</h2>
          <ul className="example-list">
            {reused.map((item, index) => (
              <li className="example-item" key={index}>
                <p className="example-text" lang="en">
                  {renderEnglish(item.en)}
                </p>
                <p className="example-translation" lang="zh-Hans">
                  {item.zh}
                </p>
                <p className="lookup-source">
                  {t("ai.reusedFrom", { word: item.source })}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}

      {entry?.note && (
        <p className="lookup-note" lang="zh-Hans">
          {entry.note}
        </p>
      )}

      {entry && (
        <footer className="lookup-meta">
          {meta?.model && (
            <span>{t("ai.byModel", { model: meta.model })}</span>
          )}
          <span className="lookup-meta-actions">
            <button
              type="button"
              className="button button-secondary button-small"
              onClick={() => void regenerate()}
            >
              {t("ai.regenerate")}
            </button>
            <button
              type="button"
              className="button button-secondary button-small"
              onClick={() => void report()}
            >
              {t("ai.report")}
            </button>
          </span>
        </footer>
      )}
    </div>
  );
}

function Extras({
  entry,
  onOpenLookup,
}: {
  entry: AiEntry;
  onOpenLookup: (term: string) => void;
}) {
  const { t } = useTranslation();
  const groups: { label: string; items: string[]; open: boolean }[] = [
    {
      label: t("ai.collocations"),
      items: entry.collocations.map((item) => `${item.en} · ${item.zh}`),
      open: true,
    },
    {
      label: t("ai.phrases"),
      items: entry.phrases.map((item) => `${item.en} · ${item.zh}`),
      open: false,
    },
    {
      label: t("entry.synonyms"),
      items: entry.synonyms.map((item) =>
        item.note ? `${item.word} — ${item.note}` : item.word,
      ),
      open: true,
    },
    {
      label: t("entry.antonyms"),
      items: entry.antonyms.map((item) =>
        item.note ? `${item.word} — ${item.note}` : item.word,
      ),
      open: false,
    },
    {
      label: t("ai.family"),
      items: entry.family.map((item) =>
        item.zh ? `${item.word} · ${item.zh}` : item.word,
      ),
      open: false,
    },
  ].filter((group) => group.items.length);

  return (
    <>
      {groups.map((group) => (
        <section className="panel" key={group.label}>
          <h2 className="panel-kicker">{group.label}</h2>
          <div className="form-chips">
            {group.items.map((item) => {
              const word = item.split(" · ")[0].split(" — ")[0];
              const [main, ...rest] = item.split(" · ");
              const gloss = rest.join(" · ");
              return (
                <button
                  type="button"
                  className="form-chip form-chip-button"
                  key={item}
                  onClick={() => onOpenLookup(word)}
                >
                  <span className="chip-main">{main}</span>
                  {gloss && <span className="chip-gloss">{gloss}</span>}
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </>
  );
}

function contentWords(text: string): string[] {
  const seen = new Set<string>();
  const words: string[] = [];
  for (const raw of text.toLowerCase().match(/[a-z][a-z'-]{2,}/g) ?? []) {
    const word = raw.replace(/'s$/, "");
    if (STOPWORDS.has(word) || seen.has(word)) continue;
    seen.add(word);
    words.push(word);
  }
  return words;
}

function ExampleWords({
  text,
  onOpenLookup,
}: {
  text: string;
  onOpenLookup: (term: string) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const words = contentWords(text);
  if (!words.length) return null;
  return (
    <>
      <button
        type="button"
        className="example-words"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {t("ai.wordsInExample")}
      </button>
      {open && (
        <div className="form-chips example-word-list">
          {words.map((word) => (
            <button
              type="button"
              className="form-chip form-chip-button"
              key={word}
              onClick={() => onOpenLookup(word)}
            >
              {word}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
