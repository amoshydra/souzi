import { useEffect, useId, useState } from "react";
import { Square, Volume2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  isSpeaking,
  playSpeech,
  stopSpeech,
  subscribeSpeech,
} from "../lib/speech";

type ExampleAudioButtonProps = {
  text: string;
  lang: "en" | "zh";
  onToast: (message: string, tone?: "default" | "error") => void;
  ariaLabel?: string;
};

/**
 * Reads one sentence aloud in its own language and toggles play/stop.
 * Sits at the end of the sentence it reads, so the scope is never ambiguous.
 */
export function ExampleAudioButton({
  text,
  lang,
  onToast,
  ariaLabel,
}: ExampleAudioButtonProps) {
  const { t } = useTranslation();
  const id = useId();
  const [active, setActive] = useState(false);

  useEffect(() => {
    const sync = () => setActive(isSpeaking(id));
    sync();
    return subscribeSpeech(sync);
  }, [id]);

  const label = active
    ? t("a11y.stopReading")
    : ariaLabel ??
      t(
        lang === "zh"
          ? "a11y.readChineseSentence"
          : "a11y.readEnglishSentence",
      );

  const toggle = () => {
    if (active) {
      stopSpeech();
      return;
    }
    void playSpeech(
      id,
      text,
      lang === "zh" ? "zh-CN" : "en-US",
      () => onToast(t("errors.speechFailed"), "error"),
    );
  };

  return (
    <button
      type="button"
      className={`example-audio${active ? " example-audio-active" : ""}`}
      aria-label={label}
      aria-pressed={active}
      onClick={toggle}
    >
      {active ? (
        <Square size={16} fill="currentColor" aria-hidden="true" />
      ) : (
        <Volume2 size={18} aria-hidden="true" />
      )}
    </button>
  );
}
