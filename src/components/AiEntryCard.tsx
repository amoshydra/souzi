import { useTranslation } from "react-i18next";
import type { AiEntry } from "../lib/ai-provider";

export function AiEntryCard({
  entry,
  model,
}: {
  entry: AiEntry;
  model?: string;
}) {
  const { t } = useTranslation();
  const lowConfidence = (entry.confidence ?? 0) < 0.4;
  const caveat =
    entry.caveat && (entry.caveat.zh || entry.caveat.en) ? entry.caveat : null;

  return (
    <article className="panel ai-entry" aria-labelledby="ai-entry-heading">
      <header className="ai-entry-head">
        <h2 id="ai-entry-heading">{entry.headword}</h2>
        <span className="ai-badge">{t("ai.generated")}</span>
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

      <dl className="ai-senses">
        {entry.senses.map((sense, index) => (
          <div key={`${sense.pos}-${index}`} className="ai-sense">
            <dt>{sense.pos}</dt>
            <dd>
              <span lang="zh-Hans">{sense.zh}</span>
              {sense.en && <span className="ai-sense-en" lang="en"> {sense.en}</span>}
            </dd>
          </div>
        ))}
      </dl>

      {entry.examples.length > 0 && (
        <section className="ai-section">
          <h3>{t("entry.examples")}</h3>
          <ul className="ai-examples">
            {entry.examples.map((example, index) => (
              <li key={index}>
                <span lang="en">{example.en}</span>
                <span className="ai-example-zh" lang="zh-Hans">
                  {example.zh}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <Chips title={t("ai.collocations")} items={entry.collocations.map((item) => `${item.en} · ${item.zh}`)} />
      <Chips title={t("ai.phrases")} items={entry.phrases.map((item) => `${item.en} · ${item.zh}`)} />
      <Chips
        title={t("entry.synonyms")}
        items={entry.synonyms.map((item) => (item.note ? `${item.word} — ${item.note}` : item.word))}
      />
      <Chips
        title={t("entry.antonyms")}
        items={entry.antonyms.map((item) => (item.note ? `${item.word} — ${item.note}` : item.word))}
      />
      <Chips
        title={t("ai.family")}
        items={entry.family.map((item) =>
          item.zh ? `${item.word}${item.pos ? ` (${item.pos})` : ""} · ${item.zh}` : item.word,
        )}
      />

      {entry.note && (
        <p className="ai-note" lang="zh-Hans">
          {entry.note}
        </p>
      )}

      <footer className="ai-footer">
        {model && <span>{t("ai.byModel", { model })}</span>}
        <span>{t("ai.disclaimer")}</span>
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
