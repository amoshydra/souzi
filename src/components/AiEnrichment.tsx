import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  hydrateAiProvider,
  loadAiProvider,
  type AiEntry,
  type AiMeta,
} from "../lib/ai-provider";
import {
  cachedEntry,
  generateEntry,
  regenerateEntry,
} from "../lib/ai-entry-service";
import type { ReusedExample } from "../lib/db";
import { AiEntryCard } from "./AiEntryCard";

/**
 * Automatic AI section on an existing dictionary entry: cache first, then
 * core, then extras. Renders nothing when no provider is configured.
 */
export function AiEnrichment({ word }: { word: string }) {
  const { t } = useTranslation();
  const [enabled, setEnabled] = useState<boolean>(Boolean(loadAiProvider()));
  const [entry, setEntry] = useState<AiEntry | null>(null);
  const [meta, setMeta] = useState<AiMeta | null>(null);
  const [reused, setReused] = useState<ReusedExample[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    const run = async () => {
      await hydrateAiProvider();
      const provider = loadAiProvider();
      if (!active) return;
      setEnabled(Boolean(provider));
      if (!provider) return;
      const cached = await cachedEntry(word);
      if (cached && active) {
        setEntry(cached.entry);
        setMeta(cached.meta);
        setReused(cached.reused);
        return;
      }
      setBusy(true);
      try {
        const result = await generateEntry(provider, word, (phase, next) => {
          if (!active) return;
          setEntry(next);
          if (phase === "extras") setBusy(false);
        });
        if (!active) return;
        setEntry(result.entry);
        setMeta(result.meta);
        setReused(result.reused);
      } catch {
        if (active) setFailed(true);
      } finally {
        if (active) setBusy(false);
      }
    };
    void run();
    return () => {
      active = false;
    };
  }, [word]);

  if (!enabled) return null;
  if (failed && !entry) {
    return <p className="ai-status">{t("ai.failed")}</p>;
  }
  if (!entry) {
    return (
      <section className="panel ai-entry ai-entry-skeleton" aria-busy="true">
        <p className="ai-status">{t("ai.generating")}</p>
      </section>
    );
  }

  return (
    <AiEntryCard
      entry={entry}
      model={meta?.model}
      reused={reused}
      compact
      regenerating={busy}
      onRegenerate={() => {
        const provider = loadAiProvider();
        if (!provider) return;
        setBusy(true);
        void regenerateEntry(provider, word, (phase, next) => {
          setEntry(next);
          if (phase === "extras") setBusy(false);
        })
          .then((result) => {
            setEntry(result.entry);
            setMeta(result.meta);
            setReused(result.reused);
          })
          .finally(() => setBusy(false));
      }}
    />
  );
}
