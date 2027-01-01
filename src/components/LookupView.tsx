import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  addAiHistory,
  addRecentLookup,
  isAiFavorite,
  toggleAiFavorite,
  type ReusedExample,
} from "../lib/db";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import { speakChinese, speakEnglish } from "../lib/speech";
import { ExampleAudioButton } from "./ExampleAudioButton";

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
  onSavedChange,
  onToast,
}: {
  term: string;
  onBack: () => void;
  onOpenLookup: (term: string) => void;
  onOpenSettings: () => void;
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
  const historyTerm = useRef<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [updating, setUpdating] = useState(false);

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
        setStatus(t("ai.entryReady"));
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
        setStatus(t("ai.entryReady"));
      } catch (caught) {
        if (!active) return;
        setStatus(t("ai.failed"));
        setError(describeError(caught));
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
    void isAiFavorite(term.trim().toLowerCase()).then((value) => {
      if (active) setSaved(value);
    });
    return () => {
      active = false;
    };
  }, [term]);

  useEffect(() => {
    if (!entry) return;
    if (historyTerm.current === term) return;
    historyTerm.current = term;
    const remember = async () => {
      const normalized = term.trim().toLowerCase();
      const gloss =
        direction === "zh"
          ? entry.senses[0]?.en || entry.senses[0]?.zh || ""
          : entry.senses[0]?.zh || entry.senses[0]?.en || "";
      await addAiHistory(normalized, direction, entry.headword ?? term);
      await addRecentLookup({
        term: normalized,
        direction,
        headword: entry.headword ?? term,
        pinyin: entry.pinyin,
        gloss,
      });
    };
    void remember();
  }, [entry, term, direction]);

  const toggleSave = async () => {
    const normalized = term.trim().toLowerCase();
    const gloss =
      direction === "zh"
        ? entry?.senses[0]?.en || entry?.senses[0]?.zh
        : entry?.senses[0]?.zh || entry?.senses[0]?.en;
    const next = await toggleAiFavorite(
      normalized,
      direction,
      entry?.headword ?? term,
      { pinyin: entry?.pinyin, gloss },
    );
    setSaved(next);
    onToast(next ? t("entry.saved") : t("entry.save"));
    onSavedChange?.();
  };

  const describeError = (caught: unknown): string => {
    if (isCorsFailure(caught)) return t("ai.corsError");
    const message = caught instanceof Error ? caught.message : String(caught);
    if (message === "missing-api-key") return t("ai.missingKey");
    if (message === "insecure-endpoint") return t("ai.insecureEndpoint");
    if (message === "cleartext-off") return t("ai.cleartextOff");
    if (message === "invalid-endpoint") return t("ai.invalidEndpoint");
    return message;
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
    setUpdating(true);
    try {
      const result = await regenerateEntry(provider, term, undefined, direction);
      setEntry(result.entry);
      setMeta(result.meta);
      setReused(result.reused);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setUpdating(false);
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
        {(entry?.confidence ?? 1) < 0.4 && (
          <p className="lookup-status">{t("ai.mayBeWrong")}</p>
        )}
        {entry?.caveat &&
          (entry.confidence ?? 1) < 0.7 &&
          (entry.caveat.zh || entry.caveat.en) && (
          <div
            className={`lookup-caveat ${(entry.confidence ?? 1) < 0.4 ? "lookup-caveat-warn" : ""}`}
          >
            <p lang={primaryLang === "en" ? "en" : "zh-Hans"}>
              {primaryLang === "en"
                ? entry.caveat.en || entry.caveat.zh
                : entry.caveat.zh || entry.caveat.en}
            </p>
            <p lang={secondaryLang === "en" ? "en" : "zh-Hans"}>
              {secondaryLang === "en" ? entry.caveat.en : entry.caveat.zh}
            </p>
          </div>
        )}
        {entry && (
          <div className="entry-actions lookup-actions">
            {entry && (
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
              className="entry-text-action"
              onClick={() => void speak()}
            >
              <Volume2 size={18} aria-hidden="true" />
              <span>{t("entry.listen")}</span>
            </button>
            <button
              type="button"
              className="entry-text-action"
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
              onClick={onOpenSettings}
            >
              {t("ai.openSettings")}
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
                  {mainGloss && (
                    <ExampleAudioButton
                      text={mainGloss}
                      lang={isHan(mainGloss) ? "zh" : "en"}
                      ariaLabel={t("a11y.listenTo", { word: mainGloss })}
                      onToast={onToast}
                    />
                  )}
                </span>
              </h2>
              {subGloss && (
                <p
                  className="lookup-gloss-sub"
                  lang={secondaryLang === "en" ? "en" : "zh-Hans"}
                >
                  {subGloss}
                  <ExampleAudioButton
                    text={subGloss}
                    lang={isHan(subGloss) ? "zh" : "en"}
                    ariaLabel={t("a11y.listenTo", { word: subGloss })}
                    onToast={onToast}
                  />
                </p>
              )}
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
                        {primary && (
                          <ExampleAudioButton
                            text={primary}
                            lang={primaryLang}
                            onToast={onToast}
                          />
                        )}
                      </p>
                      <p
                        className="example-translation"
                        lang={secondaryLang === "en" ? "en" : "zh-Hans"}
                      >
                        {secondaryLang === "en" && entryLatin
                          ? renderEnglish(secondary)
                          : secondary}
                        {secondary && (
                          <ExampleAudioButton
                            text={secondary}
                            lang={secondaryLang}
                            onToast={onToast}
                          />
                        )}
                      </p>
                      <ExampleWords
                        text={entryLatin ? primary : secondary}
                        onOpenLookup={onOpenLookup}
                      />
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
                  {item.en && (
                    <ExampleAudioButton
                      text={item.en}
                      lang="en"
                      onToast={onToast}
                    />
                  )}
                </p>
                <p className="example-translation" lang="zh-Hans">
                  {item.zh}
                  {item.zh && (
                    <ExampleAudioButton
                      text={item.zh}
                      lang="zh"
                      onToast={onToast}
                    />
                  )}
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
          <span className="lookup-meta-actions">
            <button
              type="button"
              className="text-action"
              onClick={() => void regenerate()}
              disabled={updating}
              aria-busy={updating}
            >
              <RefreshCw size={15} aria-hidden="true" />
              {updating ? t("ai.adding") : t("ai.regenerate")}
            </button>
            <button
              type="button"
              className="text-action"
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
  const synonyms = entry.synonyms.map((item) => ({
    word: item.word,
    note: item.note ?? "",
  }));
  const antonyms = entry.antonyms.map((item) => ({
    word: item.word,
    note: item.note ?? "",
  }));

  return (
    <>
      <ChipGroup
        label={t("ai.collocations")}
        items={entry.collocations.map((item) => ({
          main: item.en,
          gloss: item.zh,
        }))}
        onOpenLookup={onOpenLookup}
      />
      <ChipGroup
        label={t("ai.phrases")}
        items={entry.phrases.map((item) => ({
          main: item.en,
          gloss: item.zh,
        }))}
        onOpenLookup={onOpenLookup}
      />
      <WordList
        label={t("entry.synonyms")}
        items={synonyms}
        onOpenLookup={onOpenLookup}
      />
      <WordList
        label={t("entry.antonyms")}
        items={antonyms}
        onOpenLookup={onOpenLookup}
      />
      <ChipGroup
        label={t("ai.family")}
        items={entry.family.map((item) => ({
          main: item.word,
          gloss: item.zh ?? "",
        }))}
        onOpenLookup={onOpenLookup}
      />
    </>
  );
}

function ChipGroup({
  label,
  items,
  onOpenLookup,
}: {
  label: string;
  items: { main: string; gloss: string }[];
  onOpenLookup: (term: string) => void;
}) {
  if (!items.length) return null;
  return (
    <section className="panel">
      <h2 className="panel-kicker">{label}</h2>
      <ul className="pair-list">
        {items.map((item) => (
          <li className="pair-row" key={`${item.main}-${item.gloss}`}>
            <button
              type="button"
              className="pair-button"
              onClick={() => onOpenLookup(item.main)}
            >
              <span className="pair-main">{item.main}</span>
              {item.gloss && item.gloss !== item.main && (
                <span className="pair-gloss">{item.gloss}</span>
              )}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function WordList({
  label,
  items,
  onOpenLookup,
}: {
  label: string;
  items: { word: string; note: string }[];
  onOpenLookup: (term: string) => void;
}) {
  if (!items.length) return null;
  return (
    <section className="panel">
      <h2 className="panel-kicker">{label}</h2>
      <ul className="related-list">
        {items.map((item) => (
          <li className="related-row" key={`${item.word}-${item.note}`}>
            <button
              type="button"
              className="related-word"
              onClick={() => onOpenLookup(item.word)}
            >
              {item.word}
            </button>
            {item.note && <span className="related-note">{item.note}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

function contentWords(text: string): string[] {
  const seen = new Set<string>();
  const words: string[] = [];
  if (/[\u3400-\u9fff]/.test(text)) {
    try {
      const segmenter = new Intl.Segmenter("zh", { granularity: "word" });
      for (const part of segmenter.segment(text)) {
        const word = part.segment.trim();
        if (!part.isWordLike || !/[\u3400-\u9fff]/.test(word) || seen.has(word)) continue;
        seen.add(word);
        words.push(word);
      }
      return words;
    } catch {
      return [];
    }
  }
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
