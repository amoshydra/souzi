package com.amoshydra.souzi;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.res.Configuration;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import androidx.core.content.pm.PackageInfoCompat;
import com.getcapacitor.BridgeActivity;
import java.io.File;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

public class MainActivity extends BridgeActivity {

    private static final String STATE_PREFS = "souzi_web_bundle";
    private static final String WEBVIEW_PREFS = "CapWebViewSettings";
    private static final String SERVER_PATH_KEY = "serverBasePath";

    @Override
    public void onCreate(Bundle savedInstanceState) {
        prepareWebBundle();
        registerPlugin(DictionaryDownloaderPlugin.class);
        registerPlugin(FullEnglishDictionaryPlugin.class);
        registerPlugin(SpeechPlugin.class);
        registerPlugin(LlmStreamPlugin.class);
        registerPlugin(WebBundlePlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        applyFontScale(getResources().getConfiguration().fontScale);
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        applyFontScale(newConfig.fontScale);
    }

    /**
     * Decide which web bundle Bridge should serve before it reads the persisted
     * server path. Rolls back a bundle that failed to mark itself healthy on the
     * previous launch, and drops any bundle left over from an older APK.
     */
    private void prepareWebBundle() {
        SharedPreferences state = getSharedPreferences(STATE_PREFS, Context.MODE_PRIVATE);
        SharedPreferences webView = getSharedPreferences(WEBVIEW_PREFS, Context.MODE_PRIVATE);
        SharedPreferences.Editor editor = state.edit();

        long versionCode = currentVersionCode();
        long lastVersion = state.getLong("lastVersionCode", -1L);
        if (lastVersion != versionCode) {
            editor.clear();
            editor.putLong("lastVersionCode", versionCode);
            editor.apply();
            webView.edit().remove(SERVER_PATH_KEY).apply();
            return;
        }

        String activeId = state.getString("activeId", "");
        String activePath = state.getString("activePath", "");
        String previousPath = state.getString("previousPath", "");
        String pendingId = state.getString("pendingId", "");

        if (!activeId.isEmpty() && !hasIndex(activePath)) {
            editor.remove("activeId").remove("activePath");
            activeId = "";
            activePath = "";
        }

        if (!activeId.isEmpty() && activeId.equals(pendingId)) {
            int attempts = state.getInt("pendingAttempts", 0);
            if (attempts >= 1) {
                // The bundle never reported a healthy boot. Put it on the
                // blocklist and fall back to the previous bundle or the APK.
                Set<String> failed = new HashSet<>();
                String raw = state.getString("failedIds", "");
                if (!raw.isEmpty()) failed.addAll(Arrays.asList(raw.split(",")));
                failed.add(activeId);
                editor.putString("failedIds", String.join(",", failed));
                editor.remove("pendingId").remove("pendingAttempts");
                if (!previousPath.isEmpty() && hasIndex(previousPath)) {
                    String previousId = state.getString("previousId", "");
                    editor.putString("activeId", previousId).putString("activePath", previousPath);
                    editor.remove("previousId").remove("previousPath");
                    activePath = previousPath;
                } else {
                    editor.remove("activeId").remove("activePath");
                    activePath = "";
                }
                editor.apply();
            } else {
                editor.putInt("pendingAttempts", attempts + 1).apply();
            }
        }

        SharedPreferences.Editor webViewEditor = webView.edit();
        if (activePath.isEmpty()) {
            webViewEditor.remove(SERVER_PATH_KEY);
        } else {
            webViewEditor.putString(SERVER_PATH_KEY, activePath);
        }
        webViewEditor.apply();
    }

    private long currentVersionCode() {
        try {
            PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
            return PackageInfoCompat.getLongVersionCode(info);
        } catch (Exception ex) {
            return 0;
        }
    }

    private boolean hasIndex(String path) {
        if (path == null || path.isEmpty()) return false;
        return new File(new File(path), "index.html").isFile();
    }

    /**
     * WebView text zoom does not follow the Android font-size setting by
     * default. Apply it on launch and whenever the configuration changes.
     */
    private void applyFontScale(float fontScale) {
        if (getBridge() == null || getBridge().getWebView() == null) return;
        getBridge()
            .getWebView()
            .getSettings()
            .setTextZoom(Math.round(fontScale * 100));
    }
}
