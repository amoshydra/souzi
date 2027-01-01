import { useEffect, useRef, useState } from "react";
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

function normalizeConfig(config: AiProviderConfig): AiProviderConfig {
  return {
    baseUrl: config.baseUrl.trim(),
    model: config.model.trim(),
    apiKey: config.apiKey.trim(),
  };
}

function isSavableConfig(config: AiProviderConfig): boolean {
  if (!config.baseUrl || !config.model) return false;
  let url: URL;
  try {
    url = new URL(config.baseUrl);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  if (!config.apiKey && !allowsNoAuth(config.baseUrl)) return false;
  return true;
}

function sameConfig(
  a: AiProviderConfig | null,
  b: AiProviderConfig,
): boolean {
  return Boolean(
    a && a.baseUrl === b.baseUrl && a.model === b.model && a.apiKey === b.apiKey,
  );
}

export function AiProviderCard({
  onSaved,
}: {
  onSaved?: () => void;
}) {
  const { t } = useTranslation();
  const [initial] = useState(() => loadAiProvider());
  const [baseUrl, setBaseUrl] = useState(initial?.baseUrl ?? "");
  const [apiKey, setApiKey] = useState(initial?.apiKey ?? "");
  const [model, setModel] = useState(initial?.model ?? "");
  const [models, setModels] = useState<string[]>([]);
  const [manualModel, setManualModel] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState<"models" | "test" | null>(null);
  const [validation, setValidation] = useState<AiValidation | null>(null);
  const [savedConfig, setSavedConfig] = useState<AiProviderConfig | null>(() =>
    initial ? { ...initial } : null,
  );
  const savedRef = useRef<AiProviderConfig | null>(
    initial ? { ...initial } : null,
  );
  const writeQueueRef = useRef<Promise<void>>(Promise.resolve());

  const config = normalizeConfig({ baseUrl, model, apiKey });
  const latestRef = useRef(config);
  latestRef.current = config;
  const keyRequired = !config.apiKey && !allowsNoAuth(config.baseUrl);
  const modelOptions = model && !models.includes(model) ? [model, ...models] : models;
  const dirty = savedConfig
    ? !sameConfig(savedConfig, config)
    : Boolean(config.baseUrl || config.apiKey || config.model);

  const enqueue = (task: () => Promise<void>): Promise<void> => {
    const next = writeQueueRef.current.then(task, task);
    writeQueueRef.current = next.catch(() => {});
    return next;
  };

  const writeConfig = (next: AiProviderConfig): Promise<void> =>
    enqueue(async () => {
      await saveAiProvider(next);
      savedRef.current = next;
      setSavedConfig(next);
      onSaved?.();
    });

  const persist = async (next: AiProviderConfig): Promise<void> => {
    const normalized = normalizeConfig(next);
    if (
      !isSavableConfig(normalized) ||
      sameConfig(savedRef.current, normalized)
    ) {
      return;
    }
    await writeConfig(normalized);
    setStatus(t("ai.saved"));
  };

  const persistRef = useRef(persist);
  persistRef.current = persist;

  useEffect(() => {
    void hydrateAiProvider().then(() => {
      const current = loadAiProvider();
      if (current) {
        setBaseUrl(current.baseUrl);
        setModel(current.model);
        setApiKey(current.apiKey);
        savedRef.current = { ...current };
        setSavedConfig({ ...current });
      }
    });
  }, []);

  useEffect(() => {
    const flush = () => {
      void persistRef.current(latestRef.current);
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
      flush();
    };
  }, []);

  const describeError = (error: unknown): string => {
    const message = error instanceof Error ? error.message : String(error);
    if (message === "missing-api-key") return t("ai.missingKey");
    if (message === "insecure-endpoint") return t("ai.insecureEndpoint");
    if (message === "cleartext-off") return t("ai.cleartextOff");
    if (message === "invalid-endpoint") return t("ai.invalidEndpoint");
    return message;
  };

  const saveCurrent = () => {
    void persistRef.current(latestRef.current);
  };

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
      if (!model) {
        setModel(list[0]);
        await persist({ ...config, model: list[0] });
      }
      setStatus(t("ai.modelsLoaded", { count: list.length }));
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
        await writeConfig(config);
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
    }
  };

  const disconnect = async () => {
    await enqueue(async () => {
      await clearAiProvider();
    });
    savedRef.current = null;
    latestRef.current = { baseUrl: "", model: "", apiKey: "" };
    setSavedConfig(null);
    setBaseUrl("");
    setApiKey("");
    setModel("");
    setModels([]);
    setManualModel(false);
    setValidation(null);
    setStatus(t("ai.disconnected"));
    onSaved?.();
  };

  const editBaseUrl = (value: string) => {
    setBaseUrl(value);
    setModels([]);
    setStatus(null);
    setValidation(null);
  };

  const editApiKey = (value: string) => {
    setApiKey(value);
    setModels([]);
    setStatus(null);
    setValidation(null);
  };

  const editModel = (value: string, saveNow: boolean) => {
    setModel(value);
    setStatus(null);
    setValidation(null);
    if (saveNow) void persist({ ...config, model: value });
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
          onChange={(event) => editBaseUrl(event.target.value)}
          onBlur={saveCurrent}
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
          onChange={(event) => editApiKey(event.target.value)}
          onBlur={saveCurrent}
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
              onChange={(event) => editModel(event.target.value, false)}
              onBlur={saveCurrent}
              placeholder={t("ai.modelNamePlaceholder")}
              autoComplete="off"
              spellCheck={false}
            />
          ) : (
            <span className="ai-select-wrap">
              <select
                value={model}
                onChange={(event) => editModel(event.target.value, true)}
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
        {(apiKey || savedConfig) && (
          <button
            type="button"
            className="button button-secondary button-small"
            onClick={() => void disconnect()}
          >
            {t("ai.disconnect")}
          </button>
        )}
      </div>

      {status ? (
        <p className="ai-status" role="status">
          {status}
        </p>
      ) : dirty ? (
        <p className="ai-status" role="status">
          {t("ai.unsavedChanges")}
        </p>
      ) : null}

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
