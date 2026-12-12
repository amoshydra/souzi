package com.amoshydra.souzi;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Server-sent-events bridge for model responses.
 *
 * CapacitorHttp buffers the whole body, so streaming requests go through this
 * plugin instead: it reads the SSE stream natively and emits accumulated text
 * as "delta" events, then "done" with the final text.
 */
@CapacitorPlugin(name = "LlmStream")
public class LlmStreamPlugin extends Plugin {

    private final ExecutorService executor = Executors.newCachedThreadPool();
    private final ConcurrentHashMap<String, HttpURLConnection> active = new ConcurrentHashMap<>();

    @PluginMethod
    public void stream(PluginCall call) {
        String url = call.getString("url");
        String body = call.getString("body", "{}");
        String id = call.getString("id", UUID.randomUUID().toString());
        JSObject headers = call.getObject("headers", new JSObject());

        executor.execute(() -> {
            HttpURLConnection connection = null;
            try {
                connection = (HttpURLConnection) new URL(url).openConnection();
                connection.setRequestMethod("POST");
                connection.setDoOutput(true);
                connection.setConnectTimeout(30000);
                connection.setReadTimeout(180000);
                connection.setRequestProperty("Accept", "text/event-stream");
                connection.setRequestProperty("Content-Type", "application/json");
                if (headers != null) {
                    for (Iterator<String> keys = headers.keys(); keys.hasNext();) {
                        String key = keys.next();
                        connection.setRequestProperty(key, headers.getString(key));
                    }
                }
                active.put(id, connection);
                try (OutputStream out = connection.getOutputStream()) {
                    out.write(body.getBytes(StandardCharsets.UTF_8));
                }

                int status = connection.getResponseCode();
                if (status < 200 || status >= 300) {
                    StringBuilder message = new StringBuilder();
                    if (connection.getErrorStream() != null) {
                        BufferedReader error = new BufferedReader(
                            new InputStreamReader(connection.getErrorStream(), StandardCharsets.UTF_8)
                        );
                        String line;
                        while ((line = error.readLine()) != null) message.append(line);
                    }
                    fail(message.length() == 0 ? String.valueOf(status) : status + " " + message, call);
                    return;
                }

                BufferedReader reader = new BufferedReader(
                    new InputStreamReader(connection.getInputStream(), StandardCharsets.UTF_8)
                );
                String contentType = connection.getContentType();
                if (contentType == null || !contentType.contains("text/event-stream")) {
                    // The provider ignored stream=true and returned one JSON body.
                    StringBuilder whole = new StringBuilder();
                    String chunk;
                    while ((chunk = reader.readLine()) != null) whole.append(chunk);
                    JSObject done = new JSObject();
                    done.put("text", whole.toString());
                    notifyListeners("done", done);
                    call.resolve(done);
                    return;
                }
                StringBuilder accumulated = new StringBuilder();
                String line;
                while ((line = reader.readLine()) != null) {
                    if (!line.startsWith("data:")) continue;
                    String data = line.substring(5).trim();
                    if (data.isEmpty() || "[DONE]".equals(data)) continue;
                    try {
                        JSONObject event = new JSONObject(data);
                        JSONArray choices = event.optJSONArray("choices");
                        if (choices == null || choices.length() == 0) continue;
                        JSONObject delta = choices.getJSONObject(0).optJSONObject("delta");
                        if (delta == null || delta.isNull("content")) continue;
                        accumulated.append(delta.getString("content"));
                        JSObject payload = new JSObject();
                        payload.put("text", accumulated.toString());
                        notifyListeners("delta", payload);
                    } catch (Exception ignored) {
                        // keep-alive or a partial event
                    }
                }

                JSObject done = new JSObject();
                done.put("text", accumulated.toString());
                notifyListeners("done", done);
                call.resolve(done);
            } catch (Exception error) {
                fail(error.getMessage() == null ? error.toString() : error.getMessage(), call);
            } finally {
                if (connection != null) connection.disconnect();
                active.remove(id);
            }
        });
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        HttpURLConnection connection = active.remove(call.getString("id"));
        if (connection != null) connection.disconnect();
        call.resolve();
    }

    private void fail(String message, PluginCall call) {
        JSObject payload = new JSObject();
        payload.put("message", message);
        notifyListeners("error", payload);
        call.reject(message);
    }
}
