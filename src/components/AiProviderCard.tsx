import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown } from "lucide-react";
import {
  allowsNoAuth,
  clearAiProvider,
  fetchAiModels,
  hydrateAiProvider,
  loadAiProvider,
  saveAiProvider,
  testAiProvider,
  type AiProviderConfig,
  type AiValidation,
} from "../lib/ai-provider";

export function AiProviderCard({
  onSaved,
}: {
  onSaved?: () => void;
}) {
  const { t } = useTranslation();
  const saved = loadAiProvider();
  const [baseUrl, setBaseUrl] = useState(saved?.baseUrl ?? "");
  const [apiKey, setApiKey] = useState(saved?.apiKey ?? "");
  const [model, setModel] = useState(saved?.model ?? "");
  const [models, setModels] = useState<string[]>([]);
  const [manualModel, setManualModel] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState<"models" | "test" | null>(null);
  const [validation, setValidation] = useState<AiValidation | null>(null);
  const [tested, setTested] = useState(false);
  const [hasSavedConfig, setHasSavedConfig] = useState(Boolean(saved));

  useEffect(() => {
    void hydrateAiProvider().then(() => {
      const current = loadAiProvider();
      if (current) {
        setBaseUrl(current.baseUrl);
        setModel(current.model);
        setApiKey(current.apiKey);
      }
    });
  }, []);

  const describeError = (error: unknown): string => {
    const message = error instanceof Error ? error.message : String(error);
    if (message === "missing-api-key") return t("ai.missingKey");
    if (message === "insecure-endpoint") return t("ai.insecureEndpoint");
    if (message === "cleartext-off") return t("ai.cleartextOff");
    if (message === "invalid-endpoint") return t("ai.invalidEndpoint");
    return message;
  };

  const config: AiProviderConfig = { baseUrl: baseUrl.trim(), model: model.trim(), apiKey: apiKey.trim() };
  const keyRequired = !config.apiKey && !allowsNoAuth(config.baseUrl);
  const modelOptions = model && !models.includes(model) ? [model, ...models] : models;

  const loadModels = async () => {
    setBusy("models");
    setStatus(null);
    try {
      const list = await fetchAiModels(config);
      setModels(list);
      if (!list.length) {
        setManualModel(true);
        setStatus(t("ai.modelListEmpty"));
        return;
      }
      setManualModel(false);
      setStatus(t("ai.modelsLoaded", { count: list.length }));
      if (!model) setModel(list[0]);
    } catch (error) {
      setManualModel(true);
      setStatus(t("ai.modelListFailed", { detail: describeError(error) }));
    } finally {
      setBusy(null);
    }
  };

  const test = async () => {
    setBusy("test");
    setStatus(t("ai.testing"));
    setValidation(null);
    try {
      const { core, validation: result } = await testAiProvider(config);
      setValidation(result);
      if (result.pass) {
        await saveAiProvider(config);
        setHasSavedConfig(true);
        onSaved?.();
      }
      setStatus(
        result.pass
          ? t("ai.connected")
          : t("ai.invalid", { count: result.errorCount }),
      );
      if (result.pass && core.entry.confidence < 0.4) {
        setStatus(t("ai.connectedLowConfidence"));
      }
    } catch (error) {
      setStatus(describeError(error));
    } finally {
      setBusy(null);
      setTested(true);
    }
  };

  const save = () => {
    void saveAiProvider(config).then(() => {
      setHasSavedConfig(true);
      setStatus(t("ai.saved"));
      onSaved?.();
    });
  };

  const disconnect = async () => {
    await clearAiProvider();
    setApiKey("");
    setModels([]);
    setValidation(null);
    setHasSavedConfig(false);
    setStatus(t("ai.disconnected"));
    onSaved?.();
  };

  return (
    <section className="settings-card ai-card">
      <div className="settings-card-head">
        <div>
          <h2>{t("ai.title")}</h2>
          <p>{t("ai.body")}</p>
        </div>
      </div>

      <label className="ai-field">
        <span>{t("ai.baseUrl")}</span>
        <input
          type="url"
          value={baseUrl}
          onChange={(event) => {
            setBaseUrl(event.target.value);
            setModels([]);
          }}
          placeholder="https://api.example.com/v1"
          autoComplete="off"
          spellCheck={false}
        />
      </label>

      <label className="ai-field">
        <span>{t("ai.apiKey")}</span>
        <input
          type="password"
          value={apiKey}
          onChange={(event) => {
            setApiKey(event.target.value);
            setModels([]);
          }}
          placeholder={t("ai.apiKeyPlaceholder")}
          autoComplete="off"
        />
      </label>

      <label className="ai-field">
        <span>{t("ai.model")}</span>
        <div className="ai-model-row">
          {manualModel ? (
            <input
              value={model}
              onChange={(event) => setModel(event.target.value)}
              placeholder={t("ai.modelNamePlaceholder")}
              autoComplete="off"
              spellCheck={false}
            />
          ) : (
            <span className="ai-select-wrap">
              <select
                value={model}
                onChange={(event) => setModel(event.target.value)}
                disabled={busy === "models"}
              >
                <option value="" disabled>
                  {t("ai.modelPlaceholder")}
                </option>
                {modelOptions.map((id) => (
                  <option key={id} value={id}>
                    {id}
                  </option>
                ))}
              </select>
              <ChevronDown
                className="ai-select-chevron"
                size={16}
                aria-hidden="true"
              />
            </span>
          )}
          <button
            type="button"
            className="button button-ghost button-small"
            onClick={() => void loadModels()}
            disabled={busy !== null || !baseUrl || keyRequired}
          >
            {busy === "models" ? t("ai.loading") : t("ai.loadModels")}
          </button>
        </div>
      </label>

      <div className="ai-actions">
        <button
          type="button"
          className="button button-primary button-small"
          onClick={() => void test()}
          disabled={busy !== null || !baseUrl || !model || keyRequired}
        >
          {busy === "test" ? t("ai.testing") : t("ai.test")}
        </button>
        <button
          type="button"
          className="button button-ghost button-small"
          onClick={save}
          disabled={!baseUrl || !model || keyRequired}
        >
          {t("ai.save")}
        </button>
        {(apiKey || hasSavedConfig) && (
          <button
            type="button"
            className="button button-ghost button-small"
            onClick={() => void disconnect()}
          >
            {t("ai.disconnect")}
          </button>
        )}
      </div>

      {status && (
        <p className="ai-status" role="status">
          {status}
        </p>
      )}

      {validation && (
        <ul className="ai-checks">
          {validation.issues.map((issue) => (
            <li
              key={issue.code + issue.detail}
              className={
                issue.ok ? "ai-check-ok" : issue.severity === "warning" ? "ai-check-warn" : "ai-check-fail"
              }
            >
              {issue.ok ? "✓" : issue.severity === "warning" ? "⚠" : "✕"} {issue.detail}
            </li>
          ))}
        </ul>
      )}

      <p className="settings-hint">{t("ai.keyStored")}</p>
    </section>
  );
}
