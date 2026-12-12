import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Monitor, Moon, Sun } from "lucide-react";
import type { Theme } from "../types";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import {
  loadAllowCleartext,
  saveAllowCleartext,
} from "../lib/ai-provider";
import {
  loadUiScale,
  saveUiScale,
  UI_SCALE_MAX,
  UI_SCALE_MIN,
  UI_SCALE_STEP,
} from "../lib/ui-scale";
import { AiInsightsCard } from "./AiInsightsCard";
import { AiProviderCard } from "./AiProviderCard";
import { LanguageSwitcher } from "./LanguageSwitcher";

export function SettingsView({
  theme,
  onThemeChange,
  onDownloads,
  onAbout,
  pendingPacks = 0,
}: {
  theme: Theme;
  onThemeChange: (theme: Theme) => void;
  onDownloads: () => void;
  onAbout: () => void;
  pendingPacks?: number;
}) {
  const { t } = useTranslation();
  useDocumentTitle(t("settings.title"));
  const [scale, setScale] = useState(() => loadUiScale());
  const [allowCleartext, setAllowCleartext] = useState(() => loadAllowCleartext());

  return (
    <div className="page settings-page">
      <header className="page-heading">
        <div className="section-kicker">{t("settings.kicker")}</div>
        <h1>{t("settings.title")}</h1>
        <p>{t("settings.subtitle")}</p>
      </header>

      <section className="settings-card">
        <div className="settings-card-head">
          <div>
            <h2>{t("settings.packsTitle")}</h2>
            <p>{t("settings.packsBody")}</p>
          </div>
        </div>
        {pendingPacks > 0 && (
          <p className="settings-pending" role="status">
            {t("settings.pendingPacks", { count: pendingPacks })}
          </p>
        )}
        <button
          type="button"
          className="button button-secondary"
          onClick={onDownloads}
        >
          {t("settings.open")}
        </button>
      </section>

      <section className="settings-card">
        <div className="settings-card-head">
          <div>
            <h2>{t("settings.textSizeTitle")}</h2>
            <p>{t("settings.textSizeBody")}</p>
          </div>
        </div>
        <div className="text-size-row">
          <input
            type="range"
            min={UI_SCALE_MIN}
            max={UI_SCALE_MAX}
            step={UI_SCALE_STEP}
            value={scale}
            aria-label={t("settings.textSizeTitle")}
            aria-valuetext={`${scale}%`}
            aria-describedby="text-size-help"
            onChange={(event) => {
              const value = Number(event.target.value);
              setScale(value);
              saveUiScale(value);
            }}
          />
          <output>{scale}%</output>
        </div>
        <p id="text-size-help" className="settings-hint">
          {t("settings.textSizeBody")}
        </p>
      </section>

      <section className="settings-card">
        <div className="settings-card-head">
          <div>
            <h2>{t("settings.languageTitle")}</h2>
            <p>{t("settings.languageBody")}</p>
          </div>
        </div>
        <LanguageSwitcher />
      </section>

      <section className="settings-card">
        <div className="settings-card-head">
          <div>
            <h2>{t("settings.appearanceTitle")}</h2>
            <p>{t("settings.appearanceBody")}</p>
          </div>
        </div>
        <div
          className="segmented"
          role="group"
          aria-label={t("settings.theme")}
        >
          {[
            {
              value: "system" as const,
              label: t("settings.themeSystem"),
              icon: Monitor,
            },
            {
              value: "light" as const,
              label: t("settings.themeLight"),
              icon: Sun,
            },
            {
              value: "dark" as const,
              label: t("settings.themeDark"),
              icon: Moon,
            },
          ].map(({ value, label, icon: Icon }) => (
            <button
              type="button"
              key={value}
              className={`segment ${theme === value ? "segment-active" : ""}`}
              onClick={() => onThemeChange(value)}
              aria-pressed={theme === value}
            >
              <Icon size={15} aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>
      </section>

      <section className="settings-card">
        <div className="settings-card-head">
          <div>
            <h2>{t("settings.aboutTitle")}</h2>
            <p>{t("settings.aboutBody")}</p>
          </div>
        </div>
        <button
          type="button"
          className="button button-secondary"
          onClick={onAbout}
        >
          {t("settings.aboutButton")}
        </button>
      </section>

      <AiProviderCard />

      <section className="settings-card">
        <div className="settings-card-head">
          <div>
            <h2>{t("ai.allowHttpTitle")}</h2>
            <p>{t("ai.allowHttpBody")}</p>
          </div>
        </div>
        <label className="settings-toggle">
          <input
            type="checkbox"
            checked={allowCleartext}
            onChange={(event) => {
              setAllowCleartext(event.target.checked);
              saveAllowCleartext(event.target.checked);
            }}
          />
          <span>{t("ai.allowHttpLabel")}</span>
        </label>
        <p className="settings-hint">{t("ai.allowHttpWarning")}</p>
      </section>

      <AiInsightsCard />

</div>
  );
}
