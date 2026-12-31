package com.amoshydra.souzi;

import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.util.Log;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Speaks a word through the system text-to-speech engine.
 *
 * The Android WebView does not expose the Web Speech Synthesis API, so the
 * web layer delegates "Listen to this word" here. The default engine is used
 * when it supports the requested language; otherwise other installed engines
 * are tried (for example GrapheneOS Speech Services is English-only while a
 * user-installed engine may cover Chinese).
 */
@CapacitorPlugin(name = "SouziSpeech")
public class SpeechPlugin extends Plugin {

    private TextToSpeech tts;
    private final AtomicBoolean ready = new AtomicBoolean(false);
    private final AtomicBoolean failed = new AtomicBoolean(false);
    private String defaultEngineName;
    private final Map<String, TextToSpeech> extraEngines = new HashMap<>();
    private final Map<String, Boolean> extraEngineFailed = new HashMap<>();
    private PluginCall pendingSpeak;
    private PendingSpeech pendingFallback;
    private final Map<String, PluginCall> speechListeners = new HashMap<>();
    private int utteranceSequence = 0;

    private static final class PendingSpeech {
        final PluginCall call;
        final String text;
        final String lang;
        final Locale locale;
        final List<String> candidates;
        int next;

        PendingSpeech(
            PluginCall call,
            String text,
            String lang,
            Locale locale,
            List<String> candidates
        ) {
            this.call = call;
            this.text = text;
            this.lang = lang;
            this.locale = locale;
            this.candidates = candidates;
        }
    }

    private static final String ENGINE_UNAVAILABLE_MESSAGE =
        "Speech engine unavailable. On GrapheneOS, allow Souzi to " +
        "interact with your TTS app (Settings -> Apps -> " +
        "Souzi -> App communication).";

    private static Locale localeFor(String lang) {
        return "en-US".equalsIgnoreCase(lang)
            ? Locale.US
            : new Locale("zh", "CN");
    }

    private UtteranceProgressListener progressListener() {
        return new UtteranceProgressListener() {
            @Override
            public void onStart(String utteranceId) {}

            @Override
            public void onDone(String utteranceId) {
                notifySpeakDone(utteranceId, null);
            }

            @Override
            public void onError(String utteranceId) {
                notifySpeakDone(utteranceId, "tts_failed");
            }

            @Override
            public void onStop(String utteranceId, boolean interrupted) {
                // A stop is a normal end for the caller, not a failure.
                notifySpeakDone(utteranceId, null);
            }

            @Override
            public void onError(String utteranceId, int errorCode) {
                notifySpeakDone(utteranceId, "tts_error_" + errorCode);
            }
        };
    }

    private void ensureEngine() {
        if (ready.get() || failed.get() || tts != null) {
            return;
        }
        tts =
            new TextToSpeech(
                getContext(),
                status -> {
                    Log.d("SouziSpeech", "init status=" + status);
                    if (status == TextToSpeech.SUCCESS) {
                        // Refuse to run with no installed TTS engine.
                        if (tts.getEngines() == null
                            || tts.getEngines().isEmpty()) {
                            Log.d("SouziSpeech", "no engines");
                            failed.set(true);
                            PluginCall call = pendingSpeak;
                            pendingSpeak = null;
                            if (call != null) {
                                call.reject(
                                    "No text-to-speech engine is installed"
                                );
                            }
                            return;
                        }
                        defaultEngineName = tts.getDefaultEngine();
                        Log.d(
                            "SouziSpeech",
                            "engines=" +
                                tts.getEngines() +
                                " default=" +
                                defaultEngineName
                        );
                        ready.set(true);
                        PluginCall call = pendingSpeak;
                        pendingSpeak = null;
                        if (call != null) {
                            dispatchSpeak(call);
                        }
                    } else {
                        failed.set(true);
                        PluginCall call = pendingSpeak;
                        pendingSpeak = null;
                        if (call != null) {
                            call.reject(ENGINE_UNAVAILABLE_MESSAGE);
                        }
                    }
                }
            );
        tts.setOnUtteranceProgressListener(progressListener());
    }

    @PluginMethod
    public void status(PluginCall call) {
        ensureEngine();
        JSObject result = new JSObject();
        result.put("ready", ready.get());
        result.put("failed", failed.get());
        call.resolve(result);
    }

    @PluginMethod
    public void speak(PluginCall call) {
        if (ready.get()) {
            dispatchSpeak(call);
        } else if (failed.get()) {
            call.reject(ENGINE_UNAVAILABLE_MESSAGE);
        } else {
            ensureEngine();
            // Engine still warming up; run once it is ready.
            pendingSpeak = call;
        }
    }

    private void dispatchSpeak(PluginCall call) {
        String text = call.getString("text");
        String lang = call.getString("lang", "en-US");
        if (text == null || text.trim().isEmpty()) {
            call.reject("Nothing to speak");
            return;
        }
        Locale locale = localeFor(lang);
        if (supports(tts, locale)) {
            runSpeak(tts, call, text, lang, locale);
            return;
        }

        // The default engine cannot speak this language. Try other installed
        // engines, such as a user TTS app with Chinese voice data.
        List<String> candidates = new ArrayList<>();
        List<TextToSpeech.EngineInfo> engines = tts.getEngines();
        if (engines != null) {
            for (TextToSpeech.EngineInfo engine : engines) {
                if (
                    engine.name != null &&
                    !engine.name.equals(defaultEngineName) &&
                    !candidates.contains(engine.name)
                ) {
                    candidates.add(engine.name);
                }
            }
        }
        if (candidates.isEmpty()) {
            rejectUnsupported(call, lang);
            return;
        }
        if (pendingFallback != null) {
            pendingFallback.call.reject("Speech replaced");
            pendingFallback = null;
        }
        PendingSpeech pending = new PendingSpeech(
            call,
            text,
            lang,
            locale,
            candidates
        );
        pendingFallback = pending;
        tryNextEngine(pending);
    }

    private void tryNextEngine(PendingSpeech pending) {
        if (pendingFallback != pending) return;
        if (pending.next >= pending.candidates.size()) {
            pendingFallback = null;
            rejectUnsupported(pending.call, pending.lang);
            return;
        }
        String engineName = pending.candidates.get(pending.next++);
        if (Boolean.TRUE.equals(extraEngineFailed.get(engineName))) {
            tryNextEngine(pending);
            return;
        }
        TextToSpeech cached = extraEngines.get(engineName);
        if (cached != null) {
            if (supports(cached, pending.locale)) {
                pendingFallback = null;
                runSpeak(cached, pending.call, pending.text, pending.lang, pending.locale);
            } else {
                tryNextEngine(pending);
            }
            return;
        }
        final TextToSpeech[] holder = new TextToSpeech[1];
        try {
            holder[0] =
                new TextToSpeech(
                    getContext(),
                    status -> {
                        Log.d(
                            "SouziSpeech",
                            "engine=" + engineName + " init status=" + status
                        );
                        if (status == TextToSpeech.SUCCESS) {
                            extraEngines.put(engineName, holder[0]);
                            holder[0].setOnUtteranceProgressListener(
                                progressListener()
                            );
                            if (pendingFallback != pending) return;
                            if (supports(holder[0], pending.locale)) {
                                pendingFallback = null;
                                runSpeak(
                                    holder[0],
                                    pending.call,
                                    pending.text,
                                    pending.lang,
                                    pending.locale
                                );
                            } else {
                                tryNextEngine(pending);
                            }
                        } else {
                            extraEngineFailed.put(engineName, true);
                            if (pendingFallback == pending) {
                                tryNextEngine(pending);
                            }
                        }
                    },
                    engineName
                );
        } catch (Exception ex) {
            Log.d("SouziSpeech", "engine=" + engineName + " failed", ex);
            extraEngineFailed.put(engineName, true);
            tryNextEngine(pending);
        }
    }

    private boolean supports(TextToSpeech engine, Locale locale) {
        int availability = engine.isLanguageAvailable(locale);
        Log.d(
            "SouziSpeech",
            "lang=" + locale.toLanguageTag() + " availability=" + availability
        );
        return availability >= TextToSpeech.LANG_AVAILABLE;
    }

    private void rejectUnsupported(PluginCall call, String lang) {
        call.reject(
            "Missing voice data for " +
                lang +
                " or no installed TTS engine supports it"
        );
    }

    private void runSpeak(
        TextToSpeech engine,
        PluginCall call,
        String text,
        String lang,
        Locale locale
    ) {
        int setResult = engine.setLanguage(locale);
        Log.d(
            "SouziSpeech",
            "setLanguage " + lang + " result=" + setResult
        );
        if (
            setResult == TextToSpeech.LANG_MISSING_DATA ||
            setResult == TextToSpeech.LANG_NOT_SUPPORTED
        ) {
            rejectUnsupported(call, lang);
            return;
        }

        engine.setSpeechRate("en-US".equalsIgnoreCase(lang) ? 0.9f : 0.85f);

        String utteranceId =
            "souzi-" + (++utteranceSequence) + "-" + System.currentTimeMillis();
        speechListeners.put(utteranceId, call);

        int result = engine.speak(
            text.trim(),
            TextToSpeech.QUEUE_FLUSH,
            null,
            utteranceId
        );
        if (result == TextToSpeech.ERROR) {
            speechListeners.remove(utteranceId);
            call.reject("Could not start speech");
        }
        // Otherwise keep the call pending until onDone/onError resolves it.
    }

    @PluginMethod
    public void stop(PluginCall call) {
        if (tts != null) {
            tts.stop();
        }
        for (TextToSpeech engine : extraEngines.values()) {
            try {
                engine.stop();
            } catch (Exception ignored) {
                // Best-effort stop.
            }
        }
        call.resolve();
    }

    private void notifySpeakDone(String utteranceId, String error) {
        PluginCall call = speechListeners.remove(utteranceId);
        if (call == null) {
            return;
        }
        if (error == null) {
            call.resolve(new JSObject());
        } else {
            call.reject("Speech failed: " + error);
        }
    }
}
