import { speakText, startSpeech } from "./speech-native";
import type { SpeakResult } from "./speech-native";

export async function speakChinese(text: string): Promise<SpeakResult> {
  return speakText(text, "zh-CN");
}

export async function speakEnglish(text: string): Promise<SpeakResult> {
  return speakText(text, "en-US");
}

/*
 * One utterance at a time across the app. Each speaker button subscribes to
 * this store, so starting a second sentence resets the first button even when
 * the platform cancelled it without firing an end event.
 */
let activeId: string | null = null;
let activeStop: (() => void) | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function subscribeSpeech(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function isSpeaking(id: string): boolean {
  return activeId === id;
}

export function stopSpeech(): void {
  const stop = activeStop;
  activeStop = null;
  activeId = null;
  stop?.();
  emit();
}

export async function playSpeech(
  id: string,
  text: string,
  lang: "zh-CN" | "en-US",
  onError?: () => void,
): Promise<void> {
  if (activeId === id) {
    stopSpeech();
    return;
  }

  stopSpeech();

  const started = await startSpeech(text, lang, onError);
  if (!started.ok) {
    onError?.();
    return;
  }

  activeId = id;
  activeStop = started.playback.stop;
  emit();

  void started.playback.done.then(() => {
    if (activeId !== id) return;
    activeId = null;
    activeStop = null;
    emit();
  });
}
