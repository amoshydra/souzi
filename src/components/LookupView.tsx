import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, Loader2, RefreshCw } from "lucide-react";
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
import type { ReusedExample } from "../lib/db";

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

export function LookupView({
  term,
  onBack,
  onOpenLookup,
  onOpenSettings,
  onToast,
}: {
  term: string;
  onBack: () => void;
  onOpenLookup: (term: string) => void;
  onOpenSettings: () => void;
  onToast: (message: string, tone?: "default" | "error") => void;
}) {
  const { t, i18n } = useTranslation();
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

  useEffect(() => {
    let active = true;
    const run = async () => {
      await hydrateAiProvider();
      const config = loadAiProvider();
      if (!active) return;
      setProvider(config);
      if (!config) {
        setLoaded(true);
        return;
      }
      setError(null);
      const cached = await cachedEntry(term, direction);
      if (cached && active) {
        setEntry(cached.entry);
        setMeta(cached.meta);
        setReused(cached.reused);
        setLoaded(true);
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
      } catch (caught) {
        if (!active) return;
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
            <button
              type="button"
              className="lookup-word"
              key={index}
              onClick={() => onOpenLookup(lower)}
            >
              {part}
            </button>
          );
        });
    },
    [entry?.headword, term, onOpenLookup],
  );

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
    if (headword.length > 14) return "entry-word entry-word-long";
    if (headword.length > 10) return "entry-word entry-word-medium";
    return "entry-word";
  }, [entry?.headword, term]);

  return (
    <div className="page entry-page lookup-page">
      <button type="button" className="back-button" onClick={onBack}>
        <ArrowLeft size={18} aria-hidden="true" /> {t("common.back")}
      </button>

      <header className="entry-hero en-entry-hero">
        <h1 className={wordClass} lang={isHan(term) ? "zh-Hans" : "en"}>
          {entry?.headword ?? term}
        </h1>
        {entry?.pinyin && (
          <div className="entry-phonetic" lang="zh-Latn">
            {entry.pinyin}
          </div>
        )}
        <div className="lookup-badges">
          <span className="lookup-badge lookup-badge-live">
            {extrasLoading ? t("ai.generating") : t("ai.live")}
          </span>
          {entry?.confidence != null && (
            <span
              className={`lookup-badge ${entry.confidence < 0.4 ? "lookup-badge-low" : ""}`}
            >
              {t("ai.confidence", {
                value: Math.round(entry.confidence * 100),
              })}
            </span>
          )}
        </div>
      </header>

      {!provider && loaded && (
        <section className="panel lookup-empty">
          <h2 className="panel-kicker">{t("ai.notConfigured")}</h2>
          <p>{t("ai.bannerBody")}</p>
          <button
            type="button"
            className="button button-primary"
            onClick={onOpenSettings}
          >
            {t("ai.openSettings")}
          </button>
        </section>
      )}

      {provider && !entry && !error && (
        <section className="panel lookup-skeleton" aria-busy="true">
          <div className="skeleton-line skeleton-line-medium" />
          <div className="skeleton-line" />
          <div className="skeleton-line skeleton-line-short" />
          <p className="lookup-status">
            <Loader2 size={15} className="spin" aria-hidden="true" />
            {t("ai.writing")}
          </p>
        </section>
      )}

      {error && (
        <section className="panel lookup-empty" role="alert">
          <p>{error}</p>
          <button
            type="button"
            className="button button-secondary"
            onClick={() => void regenerate()}
          >
            <RefreshCw size={16} aria-hidden="true" /> {t("ai.retry")}
          </button>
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
                    </li>
                  );
                })}
              </ul>
              {provider && (
                <button
                  type="button"
                  className="button button-secondary button-small lookup-more"
                  onClick={() => void more(senseIndex)}
                  disabled={moreBusy !== null}
                >
                  {moreBusy === senseIndex ? t("ai.generating") : t("ai.more")}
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
          {meta?.ms != null && <span>{meta.ms} ms</span>}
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
              return (
                <button
                  type="button"
                  className="form-chip form-chip-button"
                  key={item}
                  onClick={() => onOpenLookup(word)}
                >
                  {item}
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </>
  );
}
