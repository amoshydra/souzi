package com.amoshydra.souzi;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.os.Build;
import androidx.core.content.pm.PackageInfoCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Downloads, verifies and stages signed web bundles, then points Capacitor's
 * local server at them. The served origin stays https://localhost, so
 * IndexedDB, localStorage and native plugins are unchanged.
 */
@CapacitorPlugin(name = "WebBundle")
public class WebBundlePlugin extends Plugin {

    private static final String STATE_PREFS = "souzi_web_bundle";
    private static final String WEBVIEW_PREFS = "CapWebViewSettings";
    private static final String SERVER_PATH_KEY = "serverBasePath";
    private static final String BUNDLE_DIR = "web-bundles";
    private static final String MANIFEST_ASSET = "public/web-bundle.json";
    private static final String ALLOWED_HOST = "amoshydra.github.io";
    private static final long MAX_DOWNLOAD_BYTES = 20L * 1024 * 1024;
    private static final long MAX_UNZIPPED_BYTES = 60L * 1024 * 1024;
    private static final int BRIDGE_VERSION = 1;
    private static final String BUNDLE_ENDPOINT = "https://amoshydra.github.io/souzi/android/latest.json";

    private SharedPreferences state() {
        return getContext().getSharedPreferences(STATE_PREFS, Context.MODE_PRIVATE);
    }

    private SharedPreferences webViewPrefs() {
        return getContext().getSharedPreferences(WEBVIEW_PREFS, Context.MODE_PRIVATE);
    }

    private File bundlesDir() {
        File dir = new File(getContext().getFilesDir(), BUNDLE_DIR);
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    private long versionCode() {
        try {
            PackageInfo info = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            return PackageInfoCompat.getLongVersionCode(info);
        } catch (Exception ex) {
            return 0;
        }
    }

    private String bundledVersion() {
        try (InputStream in = getContext().getAssets().open(MANIFEST_ASSET)) {
            String text = readString(in);
            JSONObject json = new JSONObject(text);
            return json.optString("bundleId", "builtin");
        } catch (Exception ex) {
            return "builtin";
        }
    }

    private String readString(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[4096];
        int read;
        while ((read = in.read(buffer)) != -1) out.write(buffer, 0, read);
        return out.toString(StandardCharsets.UTF_8.name());
    }

    private boolean hasIndex(String path) {
        if (path == null || path.isEmpty()) return false;
        File dir = new File(path);
        return new File(dir, "index.html").isFile();
    }

    private void setPersistedServerPath(String path) {
        SharedPreferences.Editor editor = webViewPrefs().edit();
        if (path == null || path.isEmpty()) {
            editor.remove(SERVER_PATH_KEY);
        } else {
            editor.putString(SERVER_PATH_KEY, path);
        }
        editor.apply();
    }

    @PluginMethod
    public void getState(PluginCall call) {
        SharedPreferences prefs = state();
        JSObject result = new JSObject();
        result.put("activeId", prefs.getString("activeId", ""));
        result.put("activePath", prefs.getString("activePath", ""));
        result.put("previousId", prefs.getString("previousId", ""));
        result.put("pendingId", prefs.getString("pendingId", ""));
        result.put("bundledId", bundledVersion());
        result.put("bridgeVersion", BRIDGE_VERSION);
        result.put("nativeVersionCode", versionCode());
        JSONObject manifest = readBundledManifest();
        result.put("bundledVersion", manifest.optString("version", ""));
        result.put("bundledSha", manifest.optString("gitSha", ""));
        JSONArray failed = new JSArray();
        for (String id : failedIds()) failed.put(id);
        result.put("failedIds", failed);
        result.put("endpoint", BUNDLE_ENDPOINT);
        call.resolve(result);
    }

    private JSONObject readBundledManifest() {
        try (InputStream in = getContext().getAssets().open(MANIFEST_ASSET)) {
            return new JSONObject(readString(in));
        } catch (Exception ex) {
            return new JSONObject();
        }
    }

    private Set<String> failedIds() {
        Set<String> ids = new HashSet<>();
        String raw = state().getString("failedIds", "");
        if (!raw.isEmpty()) ids.addAll(Arrays.asList(raw.split(",")));
        return ids;
    }

    private void addFailed(String id) {
        if (id == null || id.isEmpty()) return;
        Set<String> ids = failedIds();
        ids.add(id);
        state().edit().putString("failedIds", String.join(",", ids)).apply();
    }

    @PluginMethod
    public void stage(PluginCall call) {
        String url = call.getString("url", "");
        String bundleId = call.getString("bundleId", "");
        String expectedSha = call.getString("sha256", "");
        Integer expectedBytes = call.getInt("bytes");
        if (url.isEmpty() || bundleId.isEmpty() || expectedSha.isEmpty() || expectedBytes == null) {
            call.reject("Missing bundle fields", "INVALID_ARGS");
            return;
        }
        if (!bundleId.matches("[A-Za-z0-9._-]+") || expectedBytes <= 0 || expectedBytes > MAX_DOWNLOAD_BYTES) {
            call.reject("Invalid bundle id or size", "INVALID_ARGS");
            return;
        }
        final int bytes = expectedBytes;
        // Keep the download off Capacitor's shared plugin thread so streaming
        // and speech calls are not blocked while a bundle downloads.
        new Thread(
            () -> stageBundle(call, url, bundleId, expectedSha, bytes),
            "souzi-web-bundle-stage"
        ).start();
    }

    private void stageBundle(PluginCall call, String url, String bundleId, String expectedSha, int expectedBytes) {
        File staging = null;
        File zip = null;
        try {
            URL remote = new URL(url);
            if (!isAllowedRemote(remote)) {
                call.reject("Bundle host is not allowed", "INVALID_HOST");
                return;
            }
            if (failedIds().contains(bundleId)) {
                call.reject("Bundle was rolled back earlier", "ROLLED_BACK");
                return;
            }

            File cacheDir = getContext().getCacheDir();
            zip = File.createTempFile("web-bundle-", ".zip", cacheDir);
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            long downloaded = downloadTo(remote, zip, digest, expectedBytes);
            if (downloaded != expectedBytes) {
                call.reject("Bundle size mismatch", "SIZE_MISMATCH");
                return;
            }
            String actualSha = hex(digest.digest());
            if (!actualSha.equalsIgnoreCase(expectedSha)) {
                call.reject("Bundle checksum mismatch", "SHA_MISMATCH");
                return;
            }

            File target = new File(bundlesDir(), bundleId);
            staging = new File(bundlesDir(), bundleId + ".staging");
            deleteRecursive(staging);
            staging.mkdirs();
            unzip(zip, staging);
            if (!new File(staging, "index.html").isFile()) {
                call.reject("Bundle has no index.html", "INVALID_BUNDLE");
                return;
            }
            deleteRecursive(target);
            if (!staging.renameTo(target)) {
                call.reject("Could not move bundle into place", "INSTALL_FAILED");
                return;
            }
            staging = null;

            JSObject result = new JSObject();
            result.put("bundleId", bundleId);
            result.put("path", target.getAbsolutePath());
            result.put("bytes", downloaded);
            result.put("sha256", actualSha);
            call.resolve(result);
        } catch (Exception ex) {
            call.reject("Could not download bundle: " + ex.getMessage(), "DOWNLOAD_FAILED");
        } finally {
            if (staging != null) deleteRecursive(staging);
            if (zip != null) zip.delete();
        }
    }

    private boolean isAllowedRemote(URL remote) {
        if (!"https".equals(remote.getProtocol())) return false;
        String host = remote.getHost();
        if (ALLOWED_HOST.equals(host)) return true;
        boolean debuggable =
            (getContext().getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        return debuggable && ("localhost".equals(host) || "127.0.0.1".equals(host) || "10.0.2.2".equals(host));
    }

    private long downloadTo(URL url, File target, MessageDigest digest, int expectedBytes) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) url.openConnection();
        connection.setConnectTimeout(15000);
        connection.setReadTimeout(30000);
        connection.setInstanceFollowRedirects(true);
        connection.setRequestProperty("Cache-Control", "no-store");
        int status = connection.getResponseCode();
        if (status != HttpURLConnection.HTTP_OK) {
            connection.disconnect();
            throw new IOException("HTTP " + status);
        }
        URL finalUrl = connection.getURL();
        if (!isAllowedRemote(finalUrl)) {
            connection.disconnect();
            throw new IOException("redirected to a disallowed host");
        }
        long total = 0;
        try (InputStream in = new BufferedInputStream(connection.getInputStream());
             OutputStream out = new BufferedOutputStream(new FileOutputStream(target))) {
            byte[] buffer = new byte[16384];
            int read;
            while ((read = in.read(buffer)) != -1) {
                total += read;
                if (total > MAX_DOWNLOAD_BYTES || total > expectedBytes + 1) {
                    throw new IOException("bundle is larger than declared");
                }
                digest.update(buffer, 0, read);
                out.write(buffer, 0, read);
            }
        } finally {
            connection.disconnect();
        }
        return total;
    }

    private void unzip(File zip, File dest) throws IOException {
        long total = 0;
        try (ZipInputStream zin = new ZipInputStream(new BufferedInputStream(new FileInputStream(zip)))) {
            ZipEntry entry;
            while ((entry = zin.getNextEntry()) != null) {
                String name = entry.getName().replace('\\', '/');
                if (name.startsWith("/") || name.contains("../") || name.equals("..")) {
                    throw new IOException("Unsafe path in bundle");
                }
                File outFile = new File(dest, name);
                String canonicalDest = dest.getCanonicalPath();
                if (!outFile.getCanonicalPath().startsWith(canonicalDest + File.separator) &&
                        !outFile.getCanonicalPath().equals(canonicalDest)) {
                    throw new IOException("Unsafe path in bundle");
                }
                if (entry.isDirectory()) {
                    outFile.mkdirs();
                    continue;
                }
                File parent = outFile.getParentFile();
                if (parent != null && !parent.exists()) parent.mkdirs();
                try (OutputStream out = new BufferedOutputStream(new FileOutputStream(outFile))) {
                    byte[] buffer = new byte[16384];
                    int read;
                    while ((read = zin.read(buffer)) != -1) {
                        total += read;
                        if (total > MAX_UNZIPPED_BYTES) throw new IOException("Bundle is too large");
                        out.write(buffer, 0, read);
                    }
                }
            }
        }
    }

    private static String hex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) sb.append(String.format("%02x", b));
        return sb.toString();
    }

    private static void deleteRecursive(File file) {
        if (file == null || !file.exists()) return;
        File[] children = file.listFiles();
        if (children != null) for (File child : children) deleteRecursive(child);
        file.delete();
    }

    @PluginMethod
    public void activate(PluginCall call) {
        String bundleId = call.getString("bundleId", "");
        boolean reload = call.getBoolean("reload", false);
        if (!bundleId.matches("[A-Za-z0-9._-]+")) {
            call.reject("Invalid bundle id", "INVALID_ARGS");
            return;
        }
        File dir = new File(bundlesDir(), bundleId);
        if (!new File(dir, "index.html").isFile()) {
            call.reject("Bundle is not installed", "NOT_STAGED");
            return;
        }
        SharedPreferences prefs = state();
        String currentPath = prefs.getString("activePath", "");
        String currentId = prefs.getString("activeId", "");
        SharedPreferences.Editor editor = prefs.edit();
        if (!currentPath.isEmpty() && !currentPath.equals(dir.getAbsolutePath())) {
            editor.putString("previousId", currentId);
            editor.putString("previousPath", currentPath);
        }
        editor.putString("activeId", bundleId);
        editor.putString("activePath", dir.getAbsolutePath());
        editor.putString("pendingId", bundleId);
        editor.putInt("pendingAttempts", 0);
        editor.apply();
        setPersistedServerPath(dir.getAbsolutePath());

        if (reload) {
            getBridge().setServerBasePath(dir.getAbsolutePath());
        }
        JSObject result = new JSObject();
        result.put("bundleId", bundleId);
        result.put("reload", reload);
        call.resolve(result);
    }

    @PluginMethod
    public void markHealthy(PluginCall call) {
        SharedPreferences prefs = state();
        String activeId = prefs.getString("activeId", "");
        String pendingId = prefs.getString("pendingId", "");
        if (!activeId.isEmpty() && activeId.equals(pendingId)) {
            prefs.edit().remove("pendingId").putInt("pendingAttempts", 0).apply();
            setPersistedServerPath(prefs.getString("activePath", ""));
            pruneBundles(prefs.getString("activeId", ""), prefs.getString("previousId", ""));
        }
        call.resolve();
    }

    private void pruneBundles(String activeId, String previousId) {
        File dir = bundlesDir();
        File[] children = dir.listFiles();
        if (children == null) return;
        for (File child : children) {
            String name = child.getName();
            if (name.endsWith(".staging")) {
                deleteRecursive(child);
                continue;
            }
            if (!name.equals(activeId) && !name.equals(previousId)) {
                deleteRecursive(child);
            }
        }
    }

    @PluginMethod
    public void reset(PluginCall call) {
        SharedPreferences.Editor editor = state().edit();
        editor.remove("activeId");
        editor.remove("activePath");
        editor.remove("previousId");
        editor.remove("previousPath");
        editor.remove("pendingId");
        editor.putInt("pendingAttempts", 0);
        editor.apply();
        setPersistedServerPath(null);
        pruneBundles("", "");
        getBridge().setServerAssetPath("public");
        call.resolve();
    }

    @PluginMethod
    public void clearFailed(PluginCall call) {
        String id = call.getString("bundleId", "");
        Set<String> ids = failedIds();
        ids.remove(id);
        state().edit().putString("failedIds", String.join(",", ids)).apply();
        call.resolve();
    }
}
