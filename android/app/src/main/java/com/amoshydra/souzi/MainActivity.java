package com.amoshydra.souzi;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.res.Configuration;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import androidx.core.content.pm.PackageInfoCompat;
import com.getcapacitor.BridgeActivity;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {

    private static final String STATE_PREFS = "souzi_web_bundle";
    private static final String WEBVIEW_PREFS = "CapWebViewSettings";
    private static final String SERVER_PATH_KEY = "serverBasePath";
    private static final String ASSET_MANIFEST = "public/web-bundle.json";
    private static final int MAX_FAILED_IDS = 10;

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
     * server path. Mirrors Capacitor's own "new binary" reset (version code or
     * name), falls back from an unusable active bundle, and rolls back a bundle
     * that failed to mark itself healthy on the previous launch.
     */
    private void prepareWebBundle() {
        SharedPreferences state = getSharedPreferences(STATE_PREFS, Context.MODE_PRIVATE);
        SharedPreferences webView = getSharedPreferences(WEBVIEW_PREFS, Context.MODE_PRIVATE);
        SharedPreferences.Editor editor = state.edit();

        long versionCode = currentVersionCode();
        String versionName = currentVersionName();
        boolean newBinary =
            state.getLong("lastVersionCode", -1L) != versionCode ||
            !versionName.equals(state.getString("lastVersionName", ""));
        if (newBinary) {
            String failed = state.getString("failedIds", "");
            editor.clear();
            editor.putLong("lastVersionCode", versionCode);
            editor.putString("lastVersionName", versionName);
            if (!failed.isEmpty()) editor.putString("failedIds", failed);
            editor.commit();
            webView.edit().remove(SERVER_PATH_KEY).commit();
            deleteRecursive(bundlesDir());
            return;
        }

        String activeId = state.getString("activeId", "");
        String activePath = state.getString("activePath", "");
        String previousId = state.getString("previousId", "");
        String previousPath = state.getString("previousPath", "");
        String pendingId = state.getString("pendingId", "");

        if (!activeId.isEmpty() && !isUsableBundle(activePath, activeId)) {
            addFailed(editor, activeId);
            if (isSafeBundlePath(activePath)) deleteRecursive(activePath);
            editor
                .remove("activeId")
                .remove("activePath")
                .remove("pendingId")
                .putInt("pendingAttempts", 0);
            activeId = "";
            activePath = "";
            pendingId = "";
            if (!previousId.isEmpty() && isUsableBundle(previousPath, previousId)) {
                editor.putString("activeId", previousId).putString("activePath", previousPath);
                activeId = previousId;
                activePath = previousPath;
                previousId = "";
                previousPath = "";
            }
            editor.remove("previousId").remove("previousPath").commit();
        }

        if (!activeId.isEmpty() && activeId.equals(pendingId)) {
            int attempts = state.getInt("pendingAttempts", 0);
            if (attempts >= 2) {
                // The bundle never reported a healthy boot. Put it on the
                // blocklist, remove it, and fall back to the previous bundle
                // or the APK baseline.
                addFailed(editor, activeId);
                editor.remove("pendingId").remove("pendingAttempts");
                if (isSafeBundlePath(activePath)) deleteRecursive(activePath);
                if (!previousPath.isEmpty() && isUsableBundle(previousPath, previousId)) {
                    editor.putString("activeId", previousId).putString("activePath", previousPath);
                    activePath = previousPath;
                } else {
                    editor.remove("activeId").remove("activePath");
                    activePath = "";
                }
                editor.remove("previousId").remove("previousPath");
                editor.commit();
            } else {
                editor.putInt("pendingAttempts", attempts + 1).commit();
            }
        }

        SharedPreferences.Editor webViewEditor = webView.edit();
        if (activePath.isEmpty()) {
            webViewEditor.remove(SERVER_PATH_KEY);
        } else {
            webViewEditor.putString(SERVER_PATH_KEY, activePath);
        }
        webViewEditor.commit();
        pruneBundlesAtBoot(
            state.getString("activeId", ""),
            state.getString("previousId", "")
        );
    }

    private void pruneBundlesAtBoot(String activeId, String previousId) {
        List<File> stale = new ArrayList<>();
        File dir = bundlesDir();
        File[] children = dir.listFiles();
        if (children != null) {
            for (File child : children) {
                String name = child.getName();
                if (name.endsWith(".staging")) {
                    stale.add(child);
                    continue;
                }
                if (!isSafeBundlePath(child.getAbsolutePath())) continue;
                if (!name.equals(activeId) && !name.equals(previousId)) {
                    stale.add(child);
                }
            }
        }
        File[] cacheFiles = getCacheDir().listFiles();
        if (cacheFiles != null) {
            for (File file : cacheFiles) {
                if (
                    file.isFile() &&
                    file.getName().startsWith("web-bundle-") &&
                    file.getName().endsWith(".zip")
                ) {
                    stale.add(file);
                }
            }
        }
        if (stale.isEmpty()) return;
        Thread cleanup = new Thread(() -> {
            for (File file : stale) deleteRecursive(file);
        }, "souzi-web-bundle-prune");
        cleanup.start();
    }

    private File bundlesDir() {
        return new File(getNoBackupFilesDir(), "web-bundles");
    }

    private boolean isSafeBundlePath(String path) {
        if (path == null || path.isEmpty()) return false;
        try {
            File parent = new File(path).getCanonicalFile().getParentFile();
            return parent != null && parent.equals(bundlesDir().getCanonicalFile());
        } catch (IOException ex) {
            return false;
        }
    }

    private void addFailed(SharedPreferences.Editor editor, String id) {
        if (id == null || id.isEmpty()) return;
        SharedPreferences state = getSharedPreferences(STATE_PREFS, Context.MODE_PRIVATE);
        String raw = state.getString("failedIds", "");
        List<String> ids = new ArrayList<>();
        if (!raw.isEmpty()) ids.addAll(Arrays.asList(raw.split(",")));
        ids.remove(id);
        ids.add(id);
        while (ids.size() > MAX_FAILED_IDS) ids.remove(0);
        editor.putString("failedIds", String.join(",", ids));
    }

    private long currentVersionCode() {
        try {
            PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
            return PackageInfoCompat.getLongVersionCode(info);
        } catch (Exception ex) {
            return 0;
        }
    }

    private String currentVersionName() {
        try {
            PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
            return info.versionName == null ? "" : info.versionName;
        } catch (Exception ex) {
            return "";
        }
    }

    private int bundledDbVersion() {
        try (InputStream in = getAssets().open(ASSET_MANIFEST)) {
            JSONObject manifest = new JSONObject(readString(in));
            return manifest.optInt("dbVersion", -1);
        } catch (Exception ex) {
            return -1;
        }
    }

    private boolean isUsableBundle(String path, String expectedId) {
        if (path == null || path.isEmpty() || expectedId == null || expectedId.isEmpty()) {
            return false;
        }
        if (!isSafeBundlePath(path)) return false;
        File dir = new File(path);
        if (!new File(dir, "index.html").isFile()) return false;
        File manifestFile = new File(dir, "web-bundle.json");
        if (!manifestFile.isFile()) return false;
        try (InputStream in = new FileInputStream(manifestFile)) {
            JSONObject manifest = new JSONObject(readString(in));
            if (!expectedId.equals(manifest.optString("bundleId", ""))) return false;
            if (manifest.optInt("schema", 0) != 1) return false;
            int minBridge = manifest.optInt("minBridge", -1);
            if (minBridge < 0 || minBridge > WebBundlePlugin.BRIDGE_VERSION) return false;
            int minNative = manifest.optInt("minNativeVersionCode", -1);
            if (minNative < 0 || minNative > currentVersionCode()) return false;
            return manifest.optInt("dbVersion", -1) == bundledDbVersion();
        } catch (Exception ex) {
            return false;
        }
    }

    private static String readString(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[4096];
        int read;
        while ((read = in.read(buffer)) != -1) out.write(buffer, 0, read);
        return out.toString("UTF-8");
    }

    private static void deleteRecursive(String path) {
        if (path == null || path.isEmpty()) return;
        deleteRecursive(new File(path));
    }

    private static void deleteRecursive(File file) {
        if (file == null || !file.exists()) return;
        File[] children = file.listFiles();
        if (children != null) for (File child : children) deleteRecursive(child);
        file.delete();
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
