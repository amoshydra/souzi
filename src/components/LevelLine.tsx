import { useTranslation } from "react-i18next";
import type { LevelSignal } from "../lib/level";

export function LevelLine({ signals }: { signals: LevelSignal[] }) {
  const { t } = useTranslation();
  if (signals.length === 0) return null;

  const label = (signal: LevelSignal): string => {
    switch (signal.kind) {
      case "frequency":
        return t(`entry.level.${signal.bucket}`);
      case "exam":
        return t(`entry.level.exam.${signal.exam}`);
      case "oxford":
        return t("entry.level.oxford");
      case "collins":
        return t("entry.level.collins", { count: signal.stars });
      case "hsk":
        return t("entry.level.hsk", { level: signal.level });
    }
  };

  return (
    <p className="level-line">
      {signals.map((signal, index) => (
        <span key={`${signal.kind}-${index}`}>
          {index > 0 && (
            <span className="level-sep" aria-hidden="true">
              {" · "}
            </span>
          )}
          {label(signal)}
        </span>
      ))}
    </p>
  );
}
