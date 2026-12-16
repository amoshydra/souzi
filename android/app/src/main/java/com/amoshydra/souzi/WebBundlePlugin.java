package com.amoshydra.souzi;

import com.getcapacitor.Bridge;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONObject;

/** Thin Capacitor bridge over {@link WebUpdater}. */
@CapacitorPlugin(name = "WebBundle")
public class WebBundlePlugin extends Plugin {

    private WebUpdater updater() {
        return WebUpdater.get(getContext());
    }

    private String servedPath() {
        Bridge bridge = getBridge();
        if (bridge == null) return "";
        String path = bridge.getServerBasePath();
        return path == null ? "" : path;
    }

    @PluginMethod
    public void getState(PluginCall call) {
        call.resolve(toJSObject(updater().stateJson(servedPath())));
    }

    @PluginMethod
    public void check(PluginCall call) {
        startCheck(call, false, false);
    }

    @PluginMethod
    public void autoCheck(PluginCall call) {
        boolean wifiOnly = Boolean.TRUE.equals(call.getBoolean("wifiOnly", false));
        startCheck(call, true, wifiOnly);
    }

    private void startCheck(PluginCall call, boolean auto, boolean wifiOnly) {
        if (updater().isFdroidInstall()) {
            call.resolve(toJSObject(updater().simpleResult("unsupported")));
            return;
        }
        updater().check(auto, wifiOnly, result -> resolveFromWorker(call, result));
    }

    private static JSObject toJSObject(JSONObject object) {
        try {
            return JSObject.fromJSONObject(object);
        } catch (Exception ex) {
            return new JSObject();
        }
    }

    private void resolveFromWorker(PluginCall call, JSONObject result) {
        Bridge bridge = getBridge();
        Runnable deliver = () -> {
            try {
                if (result.has("state")) {
                    result.put("state", updater().stateJson(servedPath()));
                }
            } catch (Exception ignored) {
                // Keep the worker's state snapshot if refresh fails.
            }
            call.resolve(toJSObject(result));
        };
        if (bridge != null) {
            bridge.executeOnMainThread(deliver);
        } else {
            deliver.run();
        }
    }

    @PluginMethod
    public void markHealthy(PluginCall call) {
        boolean pending = updater().markHealthy(servedPath());
        JSObject result = new JSObject();
        result.put("pending", pending);
        call.resolve(result);
    }

    @PluginMethod
    public void restart(PluginCall call) {
        if (updater().isFdroidInstall()) {
            call.reject("Updates are handled by F-Droid", "DISABLED");
            return;
        }
        Bridge bridge = getBridge();
        if (bridge == null) {
            call.reject("Bridge is not ready", "UNAVAILABLE");
            return;
        }
        try {
            String path = updater().restartPending(servedPath());
            JSObject result = new JSObject();
            if (path == null) {
                result.put("reloaded", false);
                call.resolve(result);
                return;
            }
            bridge.setServerBasePath(path);
            result.put("reloaded", true);
            call.resolve(result);
        } catch (WebUpdater.OtaException ex) {
            call.reject(ex.getMessage(), ex.code);
        }
    }

    @PluginMethod
    public void reset(PluginCall call) {
        if (updater().isFdroidInstall()) {
            call.reject("Updates are handled by F-Droid", "DISABLED");
            return;
        }
        Bridge bridge = getBridge();
        if (bridge == null) {
            call.reject("Bridge is not ready", "UNAVAILABLE");
            return;
        }
        updater().reset();
        bridge.setServerAssetPath("public");
        call.resolve();
    }
}
