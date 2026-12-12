import { useTranslation } from "react-i18next";
import type { AiEntry } from "../lib/ai-provider";
import type { ReusedExample } from "../lib/db";

export function AiEntryCard({
  entry,
  model,
  reused = [],
  compact = false,
  onReport,
  onRegenerate,
  regenerating = false,
}: {
  entry: AiEntry;
  model?: string;
  reused?: ReusedExample[];
  compact?: boolean;
  onReport?: () => void;
  onRegenerate?: () => void;
  regenerating?: boolean;
}) {
  const { t } = useTranslation();
  const lowConfidence = (entry.confidence ?? 0) < 0.4;
  const caveat =
    entry.caveat && (entry.caveat.zh || entry.caveat.en) ? entry.caveat : null;
  const hasExtras =
    (entry.collocations?.length ?? 0) +
      (entry.phrases?.length ?? 0) +
      (entry.synonyms?.length ?? 0) +
      (entry.antonyms?.length ?? 0) +
      (entry.family?.length ?? 0) >
    0;

  return (
    <article className="panel ai-entry" aria-labelledby="ai-entry-heading">
      <header className="ai-entry-head">
        {!compact && <h2 id="ai-entry-heading">{entry.headword}</h2>}
        <span className="ai-badge">{t("ai.generated")}</span>
        {entry.pinyin && <span className="ai-pinyin" lang="zh-Latn">{entry.pinyin}</span>}
        {entry.kind && entry.kind !== "word" && (
          <span className="ai-kind">{entry.kind}</span>
        )}
        <span className={`ai-confidence ${lowConfidence ? "low" : ""}`}>
          {t("ai.confidence", { value: Math.round((entry.confidence ?? 0) * 100) })}
        </span>
      </header>

      {caveat && (
        <div className="ai-caveat">
          <p lang="zh-Hans">{caveat.zh}</p>
          {caveat.en && <p lang="en">{caveat.en}</p>}
        </div>
      )}

      <div className="ai-senses">
        {entry.senses.map((sense, index) => (
          <section key={`${sense.pos}-${index}`} className="ai-sense-block">
            <div className="ai-sense">
              <span className="ai-sense-pos">{sense.pos}</span>
              <span lang="zh-Hans">{sense.zh}</span>
              {sense.en && (
                <span className="ai-sense-en" lang="en">
                  {sense.en}
                </span>
              )}
            </div>
            {(sense.examples?.length ?? 0) > 0 && (
              <ul className="ai-examples">
                {sense.examples.map((example, exampleIndex) => (
                  <li key={exampleIndex}>
                    <span lang="en">{example.en}</span>
                    <span className="ai-example-zh" lang="zh-Hans">
                      {example.zh}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>

      {hasExtras && (
        <>
          <Chips title={t("ai.collocations")} items={(entry.collocations ?? []).map((item) => `${item.en} · ${item.zh}`)} />
          <Chips title={t("ai.phrases")} items={(entry.phrases ?? []).map((item) => `${item.en} · ${item.zh}`)} />
          <Chips
            title={t("entry.synonyms")}
            items={(entry.synonyms ?? []).map((item) => (item.note ? `${item.word} — ${item.note}` : item.word))}
          />
          <Chips
            title={t("entry.antonyms")}
            items={(entry.antonyms ?? []).map((item) => (item.note ? `${item.word} — ${item.note}` : item.word))}
          />
          <Chips
            title={t("ai.family")}
            items={(entry.family ?? []).map((item) =>
              item.zh ? `${item.word}${item.pos ? ` (${item.pos})` : ""} · ${item.zh}` : item.word,
            )}
          />
        </>
      )}

      {!hasExtras && !compact && (
        <p className="ai-status">{t("ai.extrasPending")}</p>
      )}

      {entry.note && (
        <p className="ai-note" lang="zh-Hans">
          {entry.note}
        </p>
      )}

      {reused.length > 0 && (
        <section className="ai-section">
          <h3>{t("ai.reused")}</h3>
          <ul className="ai-examples ai-reused">
            {reused.map((example, index) => (
              <li key={index}>
                <span lang="en">{example.en}</span>
                <span className="ai-example-zh" lang="zh-Hans">
                  {example.zh}
                </span>
                <span className="ai-source">
                  {t("ai.reusedFrom", { word: example.source })}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <footer className="ai-footer">
        {model && <span>{t("ai.byModel", { model })}</span>}
        <span>{t("ai.disclaimer")}</span>
        <span className="ai-footer-actions">
          {onRegenerate && (
            <button
              type="button"
              className="button button-secondary button-small"
              onClick={onRegenerate}
              disabled={regenerating}
            >
              {regenerating ? t("ai.generating") : t("ai.regenerate")}
            </button>
          )}
          {onReport && (
            <button
              type="button"
              className="button button-secondary button-small"
              onClick={onReport}
            >
              {t("ai.report")}
            </button>
          )}
        </span>
      </footer>
    </article>
  );
}

function Chips({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <section className="ai-section ai-chips-section">
      <h3>{title}</h3>
      <div className="ai-chips">
        {items.map((item) => (
          <span key={item} className="ai-chip">
            {item}
          </span>
        ))}
      </div>
    </section>
  );
}
