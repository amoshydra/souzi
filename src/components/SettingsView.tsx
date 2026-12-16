import { useEffect, useState } from "react";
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
import {
  applyPendingWebUpdate,
  checkForWebUpdate,
  getWebBundleState,
  isOtaSupported,
  loadOtaAuto,
  loadOtaWifiOnly,
  resetToBundledWeb,
  saveOtaAuto,
  saveOtaWifiOnly,
  subscribeOtaState,
  type OtaCheckResult,
  type WebBundleState,
} from "../lib/web-update";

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
  const [otaSupported] = useState(() => isOtaSupported());
  const [bundle, setBundle] = useState<WebBundleState | null>(null);
  const [otaBusy, setOtaBusy] = useState(false);
  const [otaMessage, setOtaMessage] = useState<string | null>(null);
  const [otaError, setOtaError] = useState(false);
  const [otaAuto, setOtaAuto] = useState(() => loadOtaAuto());
  const [otaWifiOnly, setOtaWifiOnly] = useState(() => loadOtaWifiOnly());

  useEffect(() => {
    if (!otaSupported) return;
    let active = true;
    const refresh = () => {
      void getWebBundleState().then((next) => {
        if (active) setBundle(next);
      });
    };
    refresh();
    const unsubscribe = subscribeOtaState(refresh);
    return () => {
      active = false;
      unsubscribe();
    };
  }, [otaSupported]);

  const pendingReady = Boolean(
    bundle?.pendingId &&
      bundle.activeId &&
      bundle.pendingId === bundle.activeId &&
      bundle.runningId !== bundle.activeId,
  );
  const runningWebId = bundle ? bundle.runningId || bundle.bundledId : "";

  const handleCheckUpdates = async () => {
    setOtaBusy(true);
    setOtaError(false);
    setOtaMessage(t("settings.updatesChecking"));
    try {
      const result: OtaCheckResult = await checkForWebUpdate();
      if (result.status === "unsupported" || result.status === "skipped") {
        setOtaMessage(null);
        return;
      }
      if ("state" in result && result.state) setBundle(result.state);
      switch (result.status) {
        case "up-to-date":
          setOtaMessage(t("settings.updatesUpToDate"));
          break;
        case "ready":
          setOtaMessage(
            result.state.runningId === result.state.activeId
              ? t("settings.updatesUpToDate")
              : t("settings.updatesReady"),
          );
          break;
        case "needs-app-update":
          setOtaMessage(t("settings.updatesAppNeeded"));
          break;
        case "rolled-back":
          setOtaMessage(t("settings.updatesRolledBack"));
          break;
        case "error":
        default:
          setOtaError(true);
          setOtaMessage(t("settings.updatesError"));
          break;
      }
    } catch {
      setOtaError(true);
      setOtaMessage(t("settings.updatesError"));
    } finally {
      setOtaBusy(false);
    }
  };

  const handleRestartUpdate = async () => {
    setOtaBusy(true);
    try {
      const reloading = await applyPendingWebUpdate();
      if (!reloading) {
        setOtaBusy(false);
        const next = await getWebBundleState();
        if (next) setBundle(next);
        setOtaError(false);
        setOtaMessage(null);
      }
    } catch {
      setOtaBusy(false);
      setOtaError(true);
      setOtaMessage(t("settings.updatesError"));
    }
  };

  const handleResetBundle = async () => {
    if (!window.confirm(t("settings.updatesResetConfirm"))) return;
    setOtaBusy(true);
    try {
      await resetToBundledWeb();
      setOtaMessage(null);
      setOtaError(false);
      setOtaBusy(false);
    } catch {
      setOtaBusy(false);
      setOtaError(true);
      setOtaMessage(t("settings.updatesError"));
    }
  };

  return (
    <div className="page settings-page">
      <header className="page-heading">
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
          className="text-action"
          onClick={onDownloads}
        >
          {t("settings.open")}
        </button>
      </section>

      <section className="settings-card">
        <div className="settings-card-head">
          <div>
            <h2>{t("settings.textSizeTitle")}</h2>
            <p id="text-size-help">{t("settings.textSizeBody")}</p>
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
          className="text-action"
          onClick={onAbout}
        >
          {t("settings.open")}
        </button>
      </section>

      {otaSupported && bundle && !bundle.disabled && (
        <section className="settings-card">
          <div className="settings-card-head">
            <div>
              <h2>{t("settings.updatesTitle")}</h2>
              <p>{t("settings.updatesBody")}</p>
            </div>
          </div>
          <p className="settings-hint">
            {t("settings.updatesVersion", {
              version: __APP_VERSION__,
              web: runningWebId,
            })}
          </p>
          <label className="settings-toggle">
            <input
              type="checkbox"
              checked={otaAuto}
              onChange={(event) => {
                setOtaAuto(event.target.checked);
                saveOtaAuto(event.target.checked);
              }}
            />
            <span>{t("settings.updatesAuto")}</span>
          </label>
          {otaAuto && (
            <label className="settings-toggle">
              <input
                type="checkbox"
                checked={otaWifiOnly}
                onChange={(event) => {
                  setOtaWifiOnly(event.target.checked);
                  saveOtaWifiOnly(event.target.checked);
                }}
              />
              <span>{t("settings.updatesWifiOnly")}</span>
            </label>
          )}
          {(otaMessage || pendingReady) && (
            <p
              className={otaError ? "settings-pending" : "settings-hint"}
              role="status"
            >
              {otaMessage ?? t("settings.updatesReady")}
            </p>
          )}
          <div className="ota-actions">
            <button
              type="button"
              className="button button-secondary button-small"
              disabled={otaBusy}
              onClick={() => void handleCheckUpdates()}
            >
              {otaBusy ? t("settings.updatesChecking") : t("settings.updatesCheck")}
            </button>
            {pendingReady && (
              <button
                type="button"
                className="button button-primary button-small"
                disabled={otaBusy}
                onClick={() => void handleRestartUpdate()}
              >
                {t("settings.updatesRestart")}
              </button>
            )}
          </div>
          {bundle.activeId && (
            <>
              <button
                type="button"
                className="text-action"
                disabled={otaBusy}
                onClick={() => void handleResetBundle()}
              >
                {t("settings.updatesReset")}
              </button>
              <p className="settings-hint">{t("settings.updatesResetHint")}</p>
            </>
          )}
        </section>
      )}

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
