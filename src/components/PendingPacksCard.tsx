import { Download, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { deferReasonText } from "../i18n/download-reasons";
import type {
  DeferReason,
  NetworkSnapshot,
  PackId,
  PendingPack,
} from "../lib/network-policy";

/**
 * Home-screen reminder for packs the user wanted but could not download on
 * the current connection. It comes from persisted state, so it survives a
 * restart until the user installs or dismisses the pack.
 */
export function PendingPacksCard({
  pending,
  network,
  reason,
  onInstall,
  onOpenPacks,
  onDismiss,
}: {
  pending: PendingPack[];
  network: NetworkSnapshot;
  reason: DeferReason | null;
  onInstall: () => void;
  onOpenPacks: () => void;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  if (pending.length === 0) return null;

  const wifiReady = network.online && reason === null;
  const names = pending.map((entry) => ({
    id: entry.id as PackId,
    name:
      entry.id === "examples"
        ? t("packs.exampleSentences")
        : t("packs.relatedWords"),
    size:
      entry.id === "examples"
        ? t("packs.downloadSizeExamples")
        : t("packs.downloadSizeRelated"),
  }));

  return (
    <section className="pending-prompt" aria-labelledby="pending-prompt-title">
      <div className="pending-prompt-head">
        <h2 className="section-title" id="pending-prompt-title">
          {t("extras.title")}
        </h2>
        <button
          type="button"
          className="pending-prompt-dismiss"
          onClick={onDismiss}
          aria-label={t("a11y.dismissPendingPacks")}
          title={t("extras.dismiss")}
        >
          <X size={17} aria-hidden="true" />
        </button>
      </div>
      <p className="pending-prompt-body">
        {t("extras.body", { count: pending.length })}
      </p>
      <ul className="pending-prompt-list">
        {names.map((entry) => (
          <li key={entry.id}>
            <span>{entry.name}</span>
            <span className="pending-prompt-size">{entry.size}</span>
          </li>
        ))}
      </ul>
      <p className="pending-prompt-state" role="status" aria-live="polite">
        {wifiReady
          ? t("extras.wifiReady")
          : reason
            ? deferReasonText(t, reason)
            : t("extras.sizeTotal")}
      </p>
      <div className="pending-prompt-actions">
        {wifiReady && (
          <button
            type="button"
            className="button button-primary button-small"
            onClick={onInstall}
          >
            <Download size={15} aria-hidden="true" />
            {t("extras.installNow")}
          </button>
        )}
        <button
          type="button"
          className="button button-secondary button-small"
          onClick={onOpenPacks}
        >
          {t("extras.openPacks")}
        </button>
      </div>
    </section>
  );
}
