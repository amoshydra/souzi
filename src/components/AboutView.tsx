import { useTranslation } from "react-i18next";
import { ArrowLeft, BookOpen, ShieldCheck, Sparkles } from "lucide-react";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import { Logo } from "./Logo";

// lucide-react 1.x removed brand icons, so the GitHub mark is inlined here.
function GithubMark({ size = 18 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M12 .5C5.65.5.5 5.65.5 12a11.5 11.5 0 0 0 7.86 10.91c.58.1.79-.25.79-.55v-2.1c-3.2.69-3.88-1.37-3.88-1.37-.52-1.33-1.28-1.69-1.28-1.69-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.18 1.76 1.18 1.03 1.76 2.7 1.25 3.36.96.1-.75.4-1.25.73-1.54-2.56-.29-5.25-1.28-5.25-5.7 0-1.26.45-2.29 1.18-3.1-.12-.29-.51-1.46.11-3.05 0 0 .96-.31 3.15 1.18a10.9 10.9 0 0 1 5.74 0c2.18-1.49 3.14-1.18 3.14-1.18.63 1.59.24 2.76.12 3.05.74.81 1.18 1.84 1.18 3.1 0 4.43-2.69 5.4-5.26 5.69.41.36.78 1.06.78 2.14v3.17c0 .31.21.66.8.55A11.5 11.5 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
    </svg>
  );
}

export function AboutView({
  onBack,
  onOpenSettings,
}: {
  onBack: () => void;
  onOpenSettings: () => void;
}) {
  const { t } = useTranslation();
  useDocumentTitle(t("about.pageTitle"));

  return (
    <div className="page about-page">
      <button type="button" className="back-button" onClick={onBack}>
        <ArrowLeft size={18} aria-hidden="true" /> {t("common.back")}
      </button>

      <section className="hero about-hero">
        <div className="eyebrow">
          <span className="eyebrow-line" aria-hidden="true" />
          {t("about.kicker")}
          <span className="eyebrow-line" aria-hidden="true" />
        </div>
        <h1>{t("about.title")}</h1>
        <p className="hero-sub">{t("about.subtitle")}</p>
      </section>

      <div className="about-content">
        <section className="panel about-panel">
          <h2 className="panel-kicker">{t("about.dictionaryFirst")}</h2>
          <p>{t("about.dictionaryFirstBody")}</p>
          <p>{t("about.dictionaryFirstBody2")}</p>
        </section>

        <section className="how-grid" aria-label={t("about.kicker")}>
          <article className="how-card">
            <div className="how-icon">
              <BookOpen size={20} aria-hidden="true" />
            </div>
            <h2>{t("about.twoDirectionsTitle")}</h2>
            <p>{t("about.twoDirectionsBody")}</p>
          </article>
          <article className="how-card">
            <div className="how-icon">
              <ShieldCheck size={20} aria-hidden="true" />
            </div>
            <h2>{t("about.privateTitle")}</h2>
            <p>{t("about.privateBody")}</p>
          </article>
          <article className="how-card">
            <div className="how-icon">
              <Sparkles size={20} aria-hidden="true" />
            </div>
            <h2>{t("about.offlineTitle")}</h2>
            <p>{t("about.offlineBody")}</p>
          </article>
        </section>

        <section className="panel about-panel">
          <h2 className="panel-kicker">{t("about.dataTitle")}</h2>
          <p>{t("about.dataBody")}</p>
          <details className="english-details">
            <summary>{t("about.creditsSummary")}</summary>
            <ul>
              <li>
                {t("about.englishDictionary")}:{" "}
                <a
                  href="https://github.com/skywind3000/ECDICT"
                  target="_blank"
                  rel="noreferrer"
                >
                  ECDICT
                </a>{" "}
                ({t("about.mitLicense")})
              </li>
              <li>
                {t("about.chineseDictionary")}:{" "}
                <a
                  href="https://www.mdbg.net/chinese/dictionary?page=cc-cedict"
                  target="_blank"
                  rel="noreferrer"
                >
                  CC-CEDICT
                </a>{" "}
                (CC BY-SA 4.0)
              </li>
              <li>
                {t("about.wordLevels")}:{" "}
                <a
                  href="https://github.com/ivankra/hsk30"
                  target="_blank"
                  rel="noreferrer"
                >
                  HSK 3.0
                </a>{" "}
                ({t("about.mitLicense")})
              </li>
              <li>
                {t("about.wordFrequency")}:{" "}
                <a
                  href="https://github.com/fxsjy/jieba"
                  target="_blank"
                  rel="noreferrer"
                >
                  jieba
                </a>{" "}
                ({t("about.mitLicense")})
              </li>
              <li>
                {t("about.exampleSentences")}:{" "}
                <a
                  href="https://tatoeba.org"
                  target="_blank"
                  rel="noreferrer"
                >
                  Tatoeba
                </a>{" "}
                (CC BY 2.0 FR)
              </li>
              <li>
                {t("about.relatedWords")}:{" "}
                <a
                  href="https://wordnet.princeton.edu"
                  target="_blank"
                  rel="noreferrer"
                >
                  Princeton WordNet 3.1
                </a>{" "}
                (WordNet License)
              </li>
              <li>
                {t("about.appCode")}:{" "}
                <a
                  href="https://github.com/amoshydra/souzi"
                  target="_blank"
                  rel="noreferrer"
                >
                  Souzi on GitHub
                </a>{" "}
                (
                <a
                  href="https://www.apache.org/licenses/LICENSE-2.0"
                  target="_blank"
                  rel="noreferrer"
                >
                  Apache License 2.0
                </a>
                )
              </li>
            </ul>
          </details>
          <p className="about-source-note">{t("about.sourceNote")}</p>
          <div className="button-row">
            <a
              className="button button-secondary"
              href="https://github.com/amoshydra/souzi"
              target="_blank"
              rel="noreferrer"
            >
              <GithubMark size={18} />
              {t("about.viewGithub")}
            </a>
            <button
              type="button"
              className="button button-secondary"
              onClick={onOpenSettings}
            >
              {t("about.goSettings")}
            </button>
          </div>
        </section>

        <div className="about-brand">
          <Logo size={34} decorative />
          <span>{t("app.name")} {t("app.brandHan")}</span>
        </div>
        <p className="fine-print">
          {t("about.versionLine", { version: __APP_VERSION__ })}
        </p>
      </div>
    </div>
  );
}
