import { ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Entry } from "../types";

export function ResultCard({
  entry,
  onOpen,
}: {
  entry: Entry;
  onOpen: (id: number) => void;
}) {
  const { t } = useTranslation();
  const visibleDefinitions = entry.definitions.slice(0, 2);
  const remaining = entry.definitions.length - visibleDefinitions.length;

  return (
    <button
      type="button"
      className="result-card"
      onClick={() => onOpen(entry.id)}
      aria-label={t("search.openLookupAria", { term: entry.simp })}
    >
      <span className="result-card-main">
        <span className="result-card-top">
          <span className="hanzi result-hanzi" lang="zh-Hans">
            {entry.simp}
          </span>
        </span>
        <span className="pinyin" lang="zh-Latn">
          {entry.pinyin}
        </span>
        <span className="gloss" lang="en">
          {visibleDefinitions.join(" · ")}
          {remaining > 0 ? ` · +${remaining}` : ""}
        </span>
      </span>
      <ChevronRight className="result-chevron" size={20} aria-hidden="true" />
    </button>
  );
}
