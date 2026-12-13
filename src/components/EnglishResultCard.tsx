import { ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { EnglishEntry } from "../types";
import { summarizeEnglishEntry } from "../lib/english-senses";

export function EnglishResultCard({
  entry,
  onOpen,
}: {
  entry: EnglishEntry;
  onOpen: (id: number) => void;
}) {
  const { t } = useTranslation();
  const summary = summarizeEnglishEntry(entry);
  const label = summary.pos
    ? t(`entry.senses.pos.${summary.pos}`)
    : summary.domain
      ? summary.domain === "other"
        ? summary.rawDomain
        : t(`entry.senses.domain.${summary.domain}`)
      : null;
  const glosses =
    summary.glosses.length > 0 ? summary.glosses : entry.translations.slice(0, 1);

  return (
    <button
      type="button"
      className="result-card en-result-card"
      onClick={() => onOpen(entry.id)}
      aria-label={t("search.openLookupAria", { term: entry.word })}
    >
      <span className="result-card-main">
        <span className="result-card-top">
          <span className="en-word" lang="en">
            {entry.word}
          </span>
          {label && <span className="result-pos">{label}</span>}
        </span>
        {entry.phonetic && (
          <span className="en-phonetic" lang="en">
            /{entry.phonetic}/
          </span>
        )}
        <span className="gloss" lang="zh-Hans">
          {glosses.join(" · ")}
          {summary.remaining > 0 ? ` · +${summary.remaining}` : ""}
        </span>
      </span>
      <ChevronRight className="result-chevron" size={20} aria-hidden="true" />
    </button>
  );
}
