import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  estimateCost,
  loadUsage,
  resetUsage,
  type AiUsage,
} from "../lib/ai-usage";
import { loadAiProvider } from "../lib/ai-provider";
import { deleteAiReport, listAiReports } from "../lib/db";
import { reportsToJsonl } from "../lib/ai-entry-service";
import type { StoredAiReport } from "../lib/db";

export function AiInsightsCard() {
  const { t } = useTranslation();
  const [usage, setUsage] = useState<AiUsage>(() => loadUsage());
  const [reports, setReports] = useState<StoredAiReport[]>([]);
  const provider = loadAiProvider();

  useEffect(() => {
    const refresh = () => setUsage(loadUsage());
    window.addEventListener("souzi-ai-usage", refresh);
    void listAiReports().then(setReports);
    return () => window.removeEventListener("souzi-ai-usage", refresh);
  }, []);

  const inputTokens = usage.coreIn + usage.extraIn;
  const outputTokens = usage.coreOut + usage.extraOut;
  const cost = provider
    ? estimateCost(provider.model, inputTokens, outputTokens)
    : null;

  const exportReports = () => {
    const blob = new Blob([reportsToJsonl(reports)], {
      type: "application/x-ndjson",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "souzi-ai-reports.jsonl";
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <>
      <section className="settings-card">
        <div className="settings-card-head">
          <div>
            <h2>{t("ai.insightsTitle")}</h2>
            <p>{t("ai.insightsBody")}</p>
          </div>
        </div>
        <dl className="ai-insights">
          <div>
            <dt>{t("ai.entries")}</dt>
            <dd>{usage.entries.toLocaleString()}</dd>
          </div>
          <div>
            <dt>{t("ai.cacheHits")}</dt>
            <dd>{usage.cacheHits.toLocaleString()}</dd>
          </div>
          <div>
            <dt>{t("ai.tokens")}</dt>
            <dd>
              {(inputTokens / 1000).toFixed(1)}k / {(outputTokens / 1000).toFixed(1)}k
            </dd>
          </div>
          <div>
            <dt>{t("ai.reuseCount")}</dt>
            <dd>{usage.reusedExamples.toLocaleString()}</dd>
          </div>
          <div>
            <dt>{t("ai.estCost")}</dt>
            <dd>{cost === null ? "—" : `$${cost.toFixed(3)}`}</dd>
          </div>
        </dl>
        <button
          type="button"
          className="button button-secondary button-small"
          onClick={() => {
            resetUsage();
            setUsage(loadUsage());
          }}
        >
          {t("ai.reset")}
        </button>
      </section>

      <section className="settings-card">
        <div className="settings-card-head">
          <div>
            <h2>{t("ai.reportsTitle")}</h2>
            <p>{t("ai.reportsBody")}</p>
          </div>
        </div>
        {reports.length === 0 ? (
          <p className="settings-hint">{t("ai.noReports")}</p>
        ) : (
          <>
            <ul className="ai-report-list">
              {reports.map((report) => (
                <li key={report.id}>
                  <span>{report.term}</span>
                  <span className="ai-report-meta">
                    {new Date(report.savedAt).toLocaleDateString()} · {report.model}
                  </span>
                  <button
                    type="button"
                    className="button button-secondary button-small"
                    onClick={() => {
                      void deleteAiReport(report.id).then(() =>
                        setReports((current) =>
                          current.filter((item) => item.id !== report.id),
                        ),
                      );
                    }}
                  >
                    {t("ai.delete")}
                  </button>
                </li>
              ))}
            </ul>
            <button
              type="button"
              className="button button-secondary button-small"
              onClick={exportReports}
            >
              {t("ai.exportReports")}
            </button>
          </>
        )}
      </section>
    </>
  );
}
