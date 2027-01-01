import { useTranslation } from "react-i18next";
import { Star, Trash2 } from "lucide-react";
import type { AiSavedTerm } from "../lib/db";
import { useDocumentTitle } from "../hooks/useDocumentTitle";

export function SavedView({
  favorites,
  onOpen,
  onRemove,
  onBrowse,
}: {
  favorites: AiSavedTerm[];
  onOpen: (term: string) => void;
  onRemove: (term: string) => void;
  onBrowse: () => void;
}) {
  const { t } = useTranslation();
  useDocumentTitle(t("saved.title"));

  const rows = [...favorites].sort((a, b) => b.savedAt - a.savedAt);

  return (
    <div className="page saved-page">
      <header className="page-heading">
        <h1>{t("saved.title")}</h1>
        <p>
          {rows.length > 0
            ? t("saved.count", { count: rows.length })
            : t("saved.headerEmpty")}
        </p>
      </header>

      {rows.length === 0 ? (
        <div className="empty-card">
          <div className="empty-icon">
            <Star size={22} aria-hidden="true" />
          </div>
          <h2>{t("saved.emptyTitle")}</h2>
          <p>{t("saved.emptyBody")}</p>
          <button type="button" className="button button-primary" onClick={onBrowse}>
            {t("saved.findWord")}
          </button>
        </div>
      ) : (
        <div className="saved-list">
          {rows.map((row) => (
            <article className="saved-item" key={row.term}>
              <button
                type="button"
                className="saved-main"
                onClick={() => onOpen(row.term)}
              >
                <span className="saved-head">
                  <span
                    className={
                      row.direction === "zh"
                        ? "hanzi saved-hanzi"
                        : "en-word saved-en-word"
                    }
                    lang={row.direction === "zh" ? "zh-Hans" : "en"}
                  >
                    {row.headword}
                  </span>
                </span>
                {row.direction === "zh" ? (
                  row.pinyin ? (
                    <span className="pinyin" lang="zh-Latn">
                      {row.pinyin}
                    </span>
                  ) : null
                ) : row.phonetic ? (
                  <span className="en-phonetic" lang="en">
                    /{row.phonetic}/
                  </span>
                ) : null}
                <span
                  className="gloss"
                  lang={row.direction === "zh" ? "en" : "zh"}
                >
                  {row.gloss ?? t("common.viewEntry")}
                </span>
              </button>
              <button
                type="button"
                className="saved-remove"
                onClick={() => onRemove(row.term)}
                aria-label={t("a11y.removeSaved", { word: row.headword })}
              >
                <Trash2 size={18} aria-hidden="true" />
              </button>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
