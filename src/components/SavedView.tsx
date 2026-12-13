import { useTranslation } from "react-i18next";
import { ChevronRight, Star, Trash2 } from "lucide-react";
import type { EnglishSavedWord, UserWord } from "../types";
import type { AiSavedTerm } from "../lib/db";
import { useDocumentTitle } from "../hooks/useDocumentTitle";

type Row = {
  key: string;
  direction: "en" | "zh";
  headword: string;
  pinyin?: string;
  phonetic?: string;
  gloss?: string;
  savedAt: number;
  open: () => void;
  remove: () => void;
};

export function SavedView({
  favorites,
  englishFavorites,
  lookupFavorites = [],
  onOpenSimp,
  onOpenEnglish,
  onOpenLookup,
  onRemove,
  onRemoveEnglish,
  onRemoveLookup,
  onBrowse,
}: {
  favorites: UserWord[];
  englishFavorites: EnglishSavedWord[];
  lookupFavorites?: AiSavedTerm[];
  onOpenLookup?: (term: string) => void;
  onRemoveLookup?: (term: string) => void;
  onOpenSimp: (simp: string) => void;
  onOpenEnglish: (id: number, word: string) => void;
  onRemove: (simp: string) => void;
  onRemoveEnglish: (key: string) => void;
  onBrowse: () => void;
}) {
  const { t } = useTranslation();
  useDocumentTitle(t("saved.title"));

  const rows: Row[] = [
    ...favorites.map((item) => ({
      key: `zh:${item.simp}`,
      direction: "zh" as const,
      headword: item.simp,
      pinyin: item.pinyin,
      gloss: item.definitions.slice(0, 2).join(" · "),
      savedAt: item.savedAt,
      open: () => onOpenSimp(item.simp),
      remove: () => onRemove(item.simp),
    })),
    ...englishFavorites.map((item) => ({
      key: `en:${item.key}`,
      direction: "en" as const,
      headword: item.word,
      phonetic: item.phonetic,
      gloss: item.translations.slice(0, 2).join(" · "),
      savedAt: item.savedAt,
      open: () => onOpenEnglish(item.id, item.word),
      remove: () => onRemoveEnglish(item.key),
    })),
    ...lookupFavorites.map((item) => ({
      key: `lookup:${item.term}`,
      direction: item.direction,
      headword: item.headword,
      pinyin: item.pinyin,
      phonetic: item.phonetic,
      gloss: item.gloss,
      savedAt: item.savedAt,
      open: () => onOpenLookup?.(item.term),
      remove: () => onRemoveLookup?.(item.term),
    })),
  ].sort((a, b) => b.savedAt - a.savedAt);

  return (
    <div className="page saved-page">
      <header className="page-heading">
        <div className="section-kicker">{t("saved.kicker")}</div>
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
            <article className="saved-item" key={row.key}>
              <button type="button" className="saved-main" onClick={row.open}>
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
                <span className="gloss" lang={row.direction === "zh" ? "en" : "zh"}>
                  {row.gloss ?? t("common.viewEntry")}
                </span>
                <ChevronRight
                  className="row-chevron"
                  size={18}
                  aria-hidden="true"
                />
              </button>
              <button
                type="button"
                className="button button-ghost button-small saved-remove"
                onClick={row.remove}
                aria-label={t("a11y.removeSaved", { word: row.headword })}
              >
                <Trash2 size={17} aria-hidden="true" />
                {t("saved.remove")}
              </button>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
