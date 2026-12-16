package com.amoshydra.souzi;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Bundle;
import android.util.Base64;
import androidx.core.content.pm.PackageInfoCompat;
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
import java.nio.file.Files;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.PublicKey;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Owns the whole OTA state machine: boot preparation and rollback, manifest
 * fetching and signature verification, staging downloads, activation,
 * throttling and pruning. MainActivity and WebBundlePlugin are thin adapters.
 */
final class WebUpdater {

    static final int BRIDGE_VERSION = 1;
    static final String OTA_KEY_ID = "ota-1";
    static final String OTA_PUBLIC_KEY_SPKI_B64 =
        "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEDWrtt+k/LNoPw5XUJbkpnXdR4zk07OC1KvIDAknIgrnSJl1rpCUgSPkBWUOvgXYtKNXDFXrvzLXcw/GCHoNXZg==";
    static final String BUNDLE_ENDPOINT = "https://amoshydra.github.io/souzi/android/latest.json";
    static final String ALLOWED_HOST = "amoshydra.github.io";

    private static final String STATE_PREFS = "souzi_web_bundle";
    private static final String WEBVIEW_PREFS = "CapWebViewSettings";
    private static final String SERVER_PATH_KEY = "serverBasePath";
    private static final String BUNDLE_DIR = "web-bundles";
    private static final String MANIFEST_ASSET = "public/web-bundle.json";
    private static final String BUNDLE_ID_PATTERN = "[A-Za-z0-9][A-Za-z0-9_-]*";
    private static final long MAX_DOWNLOAD_BYTES = 20L * 1024 * 1024;
    private static final long MAX_UNZIPPED_BYTES = 60L * 1024 * 1024;
    private static final int MAX_MANIFEST_BYTES = 64 * 1024;
    private static final long OTA_CHECK_INTERVAL_MS = 12L * 60 * 60 * 1000;
    private static final long ERROR_RETRY_MS = 15L * 60 * 1000;
    private static final int MAX_FAILED_IDS = 10;

    private static WebUpdater instance;

    static synchronized WebUpdater get(Context context) {
        if (instance == null) instance = new WebUpdater(context.getApplicationContext());
        return instance;
    }

    interface Callback {
        void onResult(JSONObject result);
    }

    static final class OtaException extends Exception {
        final String code;

        OtaException(String code, String message) {
            super(message);
            this.code = code;
        }
    }

    private static final class Op {
        final AtomicBoolean cancelled = new AtomicBoolean(false);
        int epoch;
        volatile String targetBundleId;
        volatile HttpURLConnection connection;

        void cancel() {
            cancelled.set(true);
            HttpURLConnection current = connection;
            if (current != null) {
                try {
                    current.disconnect();
                } catch (Exception ignored) {
                    // Best-effort cancel.
                }
            }
        }
    }

    private final Context context;
    private final Object lock = new Object();
    private Op currentOp;
    private volatile Thread bootPruneThread;
    private boolean prepared;
    private int stateEpoch;

    private WebUpdater(Context context) {
        this.context = context;
    }

    private SharedPreferences prefs() {
        return context.getSharedPreferences(STATE_PREFS, Context.MODE_PRIVATE);
    }

    private SharedPreferences webViewPrefs() {
        return context.getSharedPreferences(WEBVIEW_PREFS, Context.MODE_PRIVATE);
    }

    private File bundlesDir() {
        File dir = new File(context.getNoBackupFilesDir(), BUNDLE_DIR);
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    private File bundleDir(String bundleId) {
        return new File(bundlesDir(), bundleId);
    }

    private static File pathFile(String path) {
        return path == null || path.isEmpty() ? null : new File(path);
    }

    private long versionCode() {
        try {
            PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            return PackageInfoCompat.getLongVersionCode(info);
        } catch (Exception ex) {
            return 0;
        }
    }

    private String versionName() {
        try {
            PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            return info.versionName == null ? "" : info.versionName;
        } catch (Exception ex) {
            return "";
        }
    }

    private JSONObject bundledManifest() {
        try (InputStream in = context.getAssets().open(MANIFEST_ASSET)) {
            return new JSONObject(readString(in));
        } catch (Exception ex) {
            return new JSONObject();
        }
    }

    private String bundledId() {
        return bundledManifest().optString("bundleId", "builtin");
    }

    private int bundledBuildNumber() {
        return bundledManifest().optInt("buildNumber", 0);
    }

    private int bundledDbVersion() {
        return bundledManifest().optInt("dbVersion", -1);
    }

    private JSONObject readBundleManifest(File dir) {
        if (dir == null) return null;
        File file = new File(dir, "web-bundle.json");
        if (!file.isFile()) return null;
        try (InputStream in = new FileInputStream(file)) {
            return new JSONObject(readString(in));
        } catch (Exception ex) {
            return null;
        }
    }

    private static String readString(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[4096];
        int read;
        while ((read = in.read(buffer)) != -1) out.write(buffer, 0, read);
        return out.toString(StandardCharsets.UTF_8.name());
    }

    private boolean isInsideBundlesDir(File file) throws IOException {
        if (file == null) return false;
        File parent = file.getCanonicalFile().getParentFile();
        return parent != null && parent.equals(bundlesDir().getCanonicalFile());
    }

    private boolean isSafeBundlePath(String path) {
        if (path == null || path.isEmpty()) return false;
        try {
            return isInsideBundlesDir(new File(path));
        } catch (IOException ex) {
            return false;
        }
    }

    private boolean isUsableBundle(File dir, String expectedId) {
        if (dir == null || expectedId == null || expectedId.isEmpty()) return false;
        try {
            if (!isInsideBundlesDir(dir)) return false;
        } catch (IOException ex) {
            return false;
        }
        if (!new File(dir, "index.html").isFile()) return false;
        JSONObject manifest = readBundleManifest(dir);
        if (manifest == null) return false;
        if (!expectedId.equals(manifest.optString("bundleId", ""))) return false;
        if (manifest.optInt("schema", 0) != 1) return false;
        int minBridge = manifest.optInt("minBridge", -1);
        if (minBridge < 0 || minBridge > BRIDGE_VERSION) return false;
        int minNative = manifest.optInt("minNativeVersionCode", -1);
        if (minNative < 0 || minNative > versionCode()) return false;
        if (manifest.optInt("buildNumber", 0) < 1) return false;
        return manifest.optInt("dbVersion", -1) == bundledDbVersion();
    }

    private void setPersistedServerPath(String path) {
        SharedPreferences.Editor editor = webViewPrefs().edit();
        if (path == null || path.isEmpty()) {
            editor.remove(SERVER_PATH_KEY);
        } else {
            editor.putString(SERVER_PATH_KEY, path);
        }
        editor.commit();
    }

    List<String> failedIds() {
        List<String> ids = new ArrayList<>();
        String raw = prefs().getString("failedIds", "");
        if (!raw.isEmpty()) ids.addAll(Arrays.asList(raw.split(",")));
        return ids;
    }

    private static String addFailedTo(String raw, String id) {
        if (id == null || id.isEmpty()) return raw == null ? "" : raw;
        List<String> ids = new ArrayList<>();
        if (raw != null && !raw.isEmpty()) ids.addAll(Arrays.asList(raw.split(",")));
        ids.remove(id);
        ids.add(id);
        while (ids.size() > MAX_FAILED_IDS) ids.remove(0);
        return String.join(",", ids);
    }

    boolean isFdroidInstall() {
        try {
            PackageManager pm = context.getPackageManager();
            String installer;
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                installer = pm.getInstallSourceInfo(context.getPackageName()).getInstallingPackageName();
            } else {
                installer = pm.getInstallerPackageName(context.getPackageName());
            }
            return "org.fdroid.fdroid".equals(installer) || "org.fdroid.basic".equals(installer);
        } catch (Exception ex) {
            return false;
        }
    }

    JSONObject stateJson() {
        return stateJson("");
    }

    JSONObject stateJson(String servedPath) {
        synchronized (lock) {
            SharedPreferences p = prefs();
            JSONObject bundled = bundledManifest();
            String storedActiveId = p.getString("activeId", "");
            String storedActivePath = p.getString("activePath", "");
            File activeDir = pathFile(storedActivePath);
            boolean activeUsable = !storedActiveId.isEmpty() && isUsableBundle(activeDir, storedActiveId);
            String activeId = activeUsable ? storedActiveId : "";
            JSONObject activeManifest = activeUsable ? readBundleManifest(activeDir) : null;

            String storedPreviousId = p.getString("previousId", "");
            String storedPreviousPath = p.getString("previousPath", "");
            boolean previousUsable =
                !storedPreviousId.isEmpty() &&
                isUsableBundle(pathFile(storedPreviousPath), storedPreviousId);
            String previousId = previousUsable ? storedPreviousId : "";
            String pendingId = p.getString("pendingId", "");
            if (activeId.isEmpty() || !activeId.equals(pendingId)) pendingId = "";

            String served = servedPath == null ? "" : servedPath;
            String runningId = "";
            if (!served.isEmpty()) {
                if (activeUsable && served.equals(storedActivePath)) {
                    runningId = activeId;
                } else if (previousUsable && served.equals(storedPreviousPath)) {
                    runningId = previousId;
                }
            }

            JSONObject result = new JSONObject();
            try {
                result.put("activeId", activeId);
                result.put("previousId", previousId);
                result.put("pendingId", pendingId);
                result.put("runningId", runningId);
                result.put("bundledId", bundled.optString("bundleId", "builtin"));
                result.put("bundledVersion", bundled.optString("version", ""));
                result.put("bundledBuildNumber", bundled.optInt("buildNumber", 0));
                result.put("activeBuildNumber", activeManifest == null ? 0 : activeManifest.optInt("buildNumber", 0));
                result.put("bridgeVersion", BRIDGE_VERSION);
                result.put("nativeVersionCode", versionCode());
                JSONArray failed = new JSONArray();
                for (String id : failedIds()) failed.put(id);
                result.put("failedIds", failed);
                result.put("disabled", isFdroidInstall());
            } catch (Exception ignored) {
                // JSONObject.put only fails on non-finite numbers, none here.
            }
            return result;
        }
    }

    JSONObject simpleResult(String status) {
        JSONObject result = new JSONObject();
        try {
            result.put("status", status);
        } catch (Exception ignored) {}
        return result;
    }

    private JSONObject buildResult(String status, String message, String code) {
        JSONObject result = new JSONObject();
        try {
            result.put("status", status);
            if (message != null) result.put("message", message);
            if (code != null) result.put("code", code);
            result.put("state", stateJson());
        } catch (Exception ignored) {}
        return result;
    }

    private JSONObject errorResult(Op op, Exception ex) {
        if (op != null && op.cancelled.get()) {
            return buildResult("error", "Update was cancelled", "CANCELLED");
        }
        String code = ex instanceof OtaException ? ((OtaException) ex).code : "ERROR";
        String message = ex.getMessage() == null ? ex.getClass().getSimpleName() : ex.getMessage();
        return buildResult("error", message, code);
    }

    // ---------------------------------------------------------------- boot

    void prepare(Bundle savedInstanceState) {
        synchronized (lock) {
            SharedPreferences p = prefs();
            boolean first = !prepared;
            if (first) {
                prepared = true;
                if (isFdroidInstall()) {
                    SharedPreferences.Editor editor = p.edit();
                    editor
                        .remove("activeId")
                        .remove("activePath")
                        .remove("previousId")
                        .remove("previousPath")
                        .remove("pendingId")
                        .putInt("pendingAttempts", 0)
                        .remove("lastCheckedAt")
                        .remove("retryAfter")
                        .commit();
                    setPersistedServerPath(null);
                    scheduleBootPrune("", "");
                    stateEpoch++;
                    return;
                }
                long code = versionCode();
                String name = versionName();
                JSONObject bundled = bundledManifest();
                String baseline =
                    bundled.optString("bundleId", "") +
                    ":" +
                    bundled.optInt("buildNumber", 0) +
                    ":" +
                    bundled.optString("gitSha", "");
                boolean newBinary =
                    p.getLong("lastVersionCode", -1L) != code ||
                    !name.equals(p.getString("lastVersionName", "")) ||
                    !baseline.equals(p.getString("lastBaseline", ""));
                if (newBinary) {
                    String failed = p.getString("failedIds", "");
                    SharedPreferences.Editor editor = p.edit();
                    editor
                        .clear()
                        .putLong("lastVersionCode", code)
                        .putString("lastVersionName", name)
                        .putString("lastBaseline", baseline);
                    if (!failed.isEmpty()) editor.putString("failedIds", failed);
                    editor.commit();
                    setPersistedServerPath(null);
                    scheduleBootPrune("", "");
                    stateEpoch++;
                    return;
                }
            } else if (savedInstanceState != null) {
                // In-process Activity recreation: already prepared and no new
                // boot attempt is being served.
                return;
            }

            // Count a pending boot attempt on process start and on every fresh
            // Activity launch that will serve the persisted pending path. A
            // same-process recreation (savedInstanceState != null) skips this.
            String activeId = p.getString("activeId", "");
            String activePath = p.getString("activePath", "");
            String previousId = p.getString("previousId", "");
            String previousPath = p.getString("previousPath", "");
            String pendingId = p.getString("pendingId", "");
            String failedRaw = p.getString("failedIds", "");
            SharedPreferences.Editor editor = p.edit();
            boolean rolledBack = false;

            if (!activeId.isEmpty() && !isUsableBundle(pathFile(activePath), activeId)) {
                failedRaw = addFailedTo(failedRaw, activeId);
                editor.putString("failedIds", failedRaw);
                if (isSafeBundlePath(activePath)) deleteRecursive(new File(activePath));
                editor
                    .remove("activeId")
                    .remove("activePath")
                    .remove("pendingId")
                    .putInt("pendingAttempts", 0);
                activeId = "";
                activePath = "";
                pendingId = "";
                if (!previousId.isEmpty() && isUsableBundle(pathFile(previousPath), previousId)) {
                    editor.putString("activeId", previousId).putString("activePath", previousPath);
                    activeId = previousId;
                    activePath = previousPath;
                }
                editor.remove("previousId").remove("previousPath").commit();
                previousId = "";
                previousPath = "";
                rolledBack = true;
            }

            if (!activeId.isEmpty() && activeId.equals(pendingId)) {
                int attempts = p.getInt("pendingAttempts", 0);
                if (attempts >= 2) {
                    failedRaw = addFailedTo(failedRaw, activeId);
                    editor.putString("failedIds", failedRaw);
                    editor.remove("pendingId").remove("pendingAttempts");
                    if (isSafeBundlePath(activePath)) deleteRecursive(new File(activePath));
                    if (!previousPath.isEmpty() && isUsableBundle(pathFile(previousPath), previousId)) {
                        editor.putString("activeId", previousId).putString("activePath", previousPath);
                        activePath = previousPath;
                    } else {
                        editor.remove("activeId").remove("activePath");
                        activePath = "";
                    }
                    editor.remove("previousId").remove("previousPath");
                    editor.remove("lastCheckedAt").remove("retryAfter");
                    editor.commit();
                    rolledBack = true;
                } else {
                    editor.putInt("pendingAttempts", attempts + 1).commit();
                }
            }

            if (rolledBack) {
                p.edit().remove("lastCheckedAt").remove("retryAfter").commit();
                stateEpoch++;
            }

            setPersistedServerPath(isSafeBundlePath(activePath) ? activePath : null);
            if (first) {
                scheduleBootPrune(
                    p.getString("activeId", ""),
                    p.getString("previousId", "")
                );
            }
        }
    }

    private void scheduleBootPrune(String activeId, String previousId) {
        final List<File> stale = new ArrayList<>();
        File[] children = bundlesDir().listFiles();
        if (children != null) {
            for (File child : children) {
                String name = child.getName();
                if (name.endsWith(".staging")) {
                    stale.add(child);
                    continue;
                }
                if (!isSafeBundlePath(child.getAbsolutePath())) continue;
                if (!name.equals(activeId) && !name.equals(previousId)) stale.add(child);
            }
        }
        File[] cacheFiles = context.getCacheDir().listFiles();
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
        Thread thread = new Thread(() -> {
            for (File file : stale) deleteRecursive(file);
        }, "souzi-web-bundle-prune");
        bootPruneThread = thread;
        thread.start();
    }

    private void awaitBootPrune(Op op) throws OtaException {
        Thread thread = bootPruneThread;
        if (thread == null || thread == Thread.currentThread()) return;
        for (;;) {
            checkCancelled(op);
            try {
                thread.join(100);
            } catch (InterruptedException ignored) {
                Thread.currentThread().interrupt();
                return;
            }
            if (!thread.isAlive()) return;
        }
    }

    // --------------------------------------------------------------- check

    void check(final boolean auto, final boolean wifiOnly, final Callback callback) {
        final Op op;
        synchronized (lock) {
            if (currentOp != null) {
                callback.onResult(buildResult("error", "Another update is in progress", "BUSY"));
                return;
            }
            op = new Op();
            op.epoch = stateEpoch;
            currentOp = op;
        }
        new Thread(() -> {
            JSONObject result;
            try {
                result = runCheck(op, auto, wifiOnly);
            } catch (Exception ex) {
                result = errorResult(op, ex);
            } finally {
                synchronized (lock) {
                    if (currentOp == op) currentOp = null;
                }
                op.connection = null;
            }
            callback.onResult(result);
        }, "souzi-web-bundle-check").start();
    }

    private JSONObject runCheck(Op op, boolean auto, boolean wifiOnly) {
        if (auto) {
            long now = System.currentTimeMillis();
            synchronized (lock) {
                SharedPreferences p = prefs();
                long last = p.getLong("lastCheckedAt", 0);
                if (last > 0 && now >= last && now - last < OTA_CHECK_INTERVAL_MS) {
                    return simpleResult("skipped");
                }
                long retry = p.getLong("retryAfter", 0);
                if (now < retry) {
                    if (retry - now > ERROR_RETRY_MS) {
                        // Persisted while the wall clock was ahead; ignore
                        // and clear so a clock correction cannot stall checks.
                        p.edit().remove("retryAfter").commit();
                    } else {
                        return simpleResult("skipped");
                    }
                }
            }
            if (wifiOnly && !isWifiNetwork()) return simpleResult("skipped");
        }

        JSONObject result;
        try {
            JSONObject manifest = fetchManifest(op);
            validateManifest(manifest);
            verifySignature(manifest);
            String decision;
            synchronized (lock) {
                if (op.epoch != stateEpoch) {
                    throw new OtaException("CANCELLED", "Update was cancelled");
                }
                decision = decideLocked(manifest);
            }
            if ("available".equals(decision)) {
                synchronized (lock) {
                    if (op.cancelled.get() || op.epoch != stateEpoch) {
                        throw new OtaException("CANCELLED", "Update was cancelled");
                    }
                    op.targetBundleId = manifest.optString("bundleId", "");
                }
                stageBundle(op, manifest);
                synchronized (lock) {
                    if (op.cancelled.get() || op.epoch != stateEpoch) {
                        result = buildResult("error", "Update was cancelled", "CANCELLED");
                    } else {
                        result = buildResult("ready", null, null);
                    }
                }
            } else {
                result = buildResult(decision, null, null);
            }
        } catch (Exception ex) {
            result = errorResult(op, ex);
        }

        {
            String status = result.optString("status", "error");
            synchronized (lock) {
                if (
                    op.cancelled.get() ||
                    op.epoch != stateEpoch ||
                    "CANCELLED".equals(result.optString("code", ""))
                ) {
                    return result;
                }
                SharedPreferences.Editor editor = prefs().edit();
                if (
                    "up-to-date".equals(status) ||
                    "ready".equals(status) ||
                    "needs-app-update".equals(status)
                ) {
                    editor.putLong("lastCheckedAt", System.currentTimeMillis()).remove("retryAfter");
                } else if ("error".equals(status) || "rolled-back".equals(status)) {
                    editor.putLong("retryAfter", System.currentTimeMillis() + ERROR_RETRY_MS);
                } else {
                    return result;
                }
                editor.commit();
            }
        }
        return result;
    }

    private boolean isWifiNetwork() {
        try {
            ConnectivityManager cm = (ConnectivityManager) context.getSystemService(
                Context.CONNECTIVITY_SERVICE
            );
            Network network = cm == null ? null : cm.getActiveNetwork();
            NetworkCapabilities caps = network == null ? null : cm.getNetworkCapabilities(network);
            if (caps == null) return false;
            boolean online = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
            boolean notMetered = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED);
            boolean wifi =
                caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
                caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) ||
                (caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) && notMetered);
            return online && wifi && notMetered;
        } catch (Exception ex) {
            return false;
        }
    }

    private JSONObject fetchManifest(Op op) throws OtaException {
        try {
            URL current = new URL(BUNDLE_ENDPOINT + "?t=" + System.currentTimeMillis());
            for (int hop = 0; hop <= 3; hop++) {
                checkCancelled(op);
                HttpURLConnection connection = (HttpURLConnection) current.openConnection();
                op.connection = connection;
                try {
                    checkCancelled(op);
                    connection.setConnectTimeout(15000);
                    connection.setReadTimeout(30000);
                    connection.setInstanceFollowRedirects(false);
                    connection.setRequestProperty("Cache-Control", "no-store");
                    int status = connection.getResponseCode();
                    if (
                        status == 301 ||
                        status == 302 ||
                        status == 303 ||
                        status == 307 ||
                        status == 308
                    ) {
                        String location = connection.getHeaderField("Location");
                        if (location == null || location.isEmpty()) {
                            throw new OtaException("NETWORK", "redirect without location");
                        }
                        URL next = new URL(current, location);
                        if (!isAllowedManifestUrl(next)) {
                            throw new OtaException("INVALID_HOST", "manifest redirected to a disallowed URL");
                        }
                        current = next;
                        continue;
                    }
                    if (status != HttpURLConnection.HTTP_OK) {
                        throw new OtaException("NETWORK", "manifest HTTP " + status);
                    }
                    if (connection.getContentLengthLong() > MAX_MANIFEST_BYTES) {
                        throw new OtaException("INVALID_MANIFEST", "manifest is too large");
                    }
                    ByteArrayOutputStream out = new ByteArrayOutputStream();
                    byte[] buffer = new byte[8192];
                    int read;
                    try (InputStream in = connection.getInputStream()) {
                        while ((read = in.read(buffer)) != -1) {
                            checkCancelled(op);
                            if (out.size() + read > MAX_MANIFEST_BYTES) {
                                throw new OtaException("INVALID_MANIFEST", "manifest is too large");
                            }
                            out.write(buffer, 0, read);
                        }
                    }
                    try {
                        return new JSONObject(out.toString(StandardCharsets.UTF_8.name()));
                    } catch (Exception parse) {
                        throw new OtaException("INVALID_MANIFEST", "manifest is malformed");
                    }
                } finally {
                    connection.disconnect();
                    if (op.connection == connection) op.connection = null;
                }
            }
            throw new OtaException("NETWORK", "too many redirects");
        } catch (OtaException ex) {
            throw ex;
        } catch (IOException ex) {
            if (op.cancelled.get()) {
                throw new OtaException("CANCELLED", "Update was cancelled");
            }
            String message = ex.getMessage() == null ? "network error" : ex.getMessage();
            throw new OtaException("NETWORK", message);
        }
    }

    private boolean isAllowedManifestUrl(URL url) {
        if (!"https".equals(url.getProtocol())) return false;
        if (!isAllowedRemote(url)) return false;
        if (ALLOWED_HOST.equals(url.getHost())) {
            if (url.getPort() != -1 && url.getPort() != 443) return false;
            return "/souzi/android/latest.json".equals(url.getPath());
        }
        return true;
    }

    private boolean isAllowedRemote(URL remote) {
        if (!"https".equals(remote.getProtocol())) return false;
        String host = remote.getHost();
        if (ALLOWED_HOST.equals(host)) return true;
        boolean debuggable =
            (context.getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        return (
            debuggable &&
            ("localhost".equals(host) || "127.0.0.1".equals(host) || "10.0.2.2".equals(host))
        );
    }

    private boolean isAllowedBundleUrl(URL remote) {
        if (ALLOWED_HOST.equals(remote.getHost())) {
            if (remote.getPort() != -1 && remote.getPort() != 443) return false;
            String path = remote.getPath();
            return path.startsWith("/souzi/android/bundles/") && path.endsWith(".zip");
        }
        return true;
    }

    private static int requireInt(JSONObject m, String field, int min, int max, String code) throws OtaException {
        Object value = m.opt(field);
        if (!(value instanceof Integer) && !(value instanceof Long)) {
            throw new OtaException(code, "Invalid " + field);
        }
        long number = ((Number) value).longValue();
        if (number < min || number > max) throw new OtaException(code, "Invalid " + field);
        return (int) number;
    }

    private static String requireString(JSONObject m, String field) throws OtaException {
        Object value = m.opt(field);
        if (!(value instanceof String) || ((String) value).isEmpty()) {
            throw new OtaException("INVALID_MANIFEST", "Invalid " + field);
        }
        return (String) value;
    }

    private static String requireLine(JSONObject m, String field) throws OtaException {
        String value = requireString(m, field);
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            if (c < 0x20 || c == 0x7f) {
                throw new OtaException("INVALID_MANIFEST", "Invalid " + field);
            }
        }
        return value;
    }

    private void validateManifest(JSONObject m) throws OtaException {
        requireInt(m, "schema", 1, 1, "INCOMPATIBLE");
        String bundleId = requireString(m, "bundleId");
        if (bundleId.length() > 128 || !bundleId.matches(BUNDLE_ID_PATTERN)) {
            throw new OtaException("INVALID_MANIFEST", "Invalid bundle id");
        }
        requireLine(m, "version");
        requireLine(m, "gitSha");
        requireLine(m, "builtAt");
        requireInt(m, "buildNumber", 1, Integer.MAX_VALUE, "INVALID_MANIFEST");
        requireInt(m, "minBridge", 0, Integer.MAX_VALUE, "INVALID_MANIFEST");
        requireInt(m, "minNativeVersionCode", 0, Integer.MAX_VALUE, "INVALID_MANIFEST");
        requireInt(m, "dbVersion", 0, Integer.MAX_VALUE, "INVALID_MANIFEST");
        String url = requireLine(m, "url");
        int bytes = requireInt(m, "bytes", 1, Integer.MAX_VALUE, "INVALID_MANIFEST");
        if (bytes > MAX_DOWNLOAD_BYTES) {
            throw new OtaException("INVALID_MANIFEST", "Bundle is too large");
        }
        String sha = requireString(m, "sha256");
        if (!isValidSha256(sha)) throw new OtaException("INVALID_MANIFEST", "Invalid checksum");
        String keyId = requireString(m, "keyId");
        if (!OTA_KEY_ID.equals(keyId)) {
            throw new OtaException("INVALID_SIGNATURE", "Manifest signature is invalid");
        }
        requireString(m, "signature");
        try {
            URL remote = new URL(url);
            if (!isAllowedRemote(remote) || !isAllowedBundleUrl(remote)) {
                throw new OtaException("INVALID_HOST", "Bundle host is not allowed");
            }
        } catch (OtaException ex) {
            throw ex;
        } catch (Exception ex) {
            throw new OtaException("INVALID_MANIFEST", "Invalid bundle URL");
        }
    }

    private static boolean isValidSha256(String value) {
        if (value.length() != 64) return false;
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            boolean hex =
                (c >= '0' && c <= '9') ||
                (c >= 'a' && c <= 'f') ||
                (c >= 'A' && c <= 'F');
            if (!hex) return false;
        }
        return true;
    }

    private void verifySignature(JSONObject manifest) throws OtaException {
        try {
            byte[] raw = Base64.decode(manifest.optString("signature", ""), Base64.DEFAULT);
            if (raw.length != 64) throw new OtaException("INVALID_SIGNATURE", "Manifest signature is invalid");
            byte[] der = p1363ToDer(raw);
            byte[] keyBytes = Base64.decode(OTA_PUBLIC_KEY_SPKI_B64, Base64.DEFAULT);
            PublicKey key = KeyFactory.getInstance("EC").generatePublic(
                new X509EncodedKeySpec(keyBytes)
            );
            Signature verifier = Signature.getInstance("SHA256withECDSA");
            verifier.initVerify(key);
            verifier.update(canonicalManifest(manifest).getBytes(StandardCharsets.UTF_8));
            if (!verifier.verify(der)) {
                throw new OtaException("INVALID_SIGNATURE", "Manifest signature is invalid");
            }
        } catch (OtaException ex) {
            throw ex;
        } catch (Exception ex) {
            throw new OtaException("INVALID_SIGNATURE", "Manifest signature is invalid");
        }
    }

    private static String canonicalManifest(JSONObject m) {
        return String.join(
            "\n",
            String.valueOf(m.optInt("schema", 0)),
            m.optString("bundleId", ""),
            m.optString("version", ""),
            m.optString("gitSha", ""),
            m.optString("builtAt", ""),
            String.valueOf(m.optInt("buildNumber", 0)),
            String.valueOf(m.optInt("minBridge", 0)),
            String.valueOf(m.optInt("minNativeVersionCode", 0)),
            String.valueOf(m.optInt("dbVersion", 0)),
            m.optString("url", ""),
            String.valueOf(m.optLong("bytes", 0)),
            m.optString("sha256", ""),
            m.optString("keyId", "")
        );
    }

    private static byte[] p1363ToDer(byte[] signature) throws IOException {
        byte[] r = Arrays.copyOfRange(signature, 0, 32);
        byte[] s = Arrays.copyOfRange(signature, 32, 64);
        byte[] rInt = derInteger(r);
        byte[] sInt = derInteger(s);
        int length = rInt.length + sInt.length;
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        out.write(0x30);
        if (length < 0x80) {
            out.write(length);
        } else {
            out.write(0x81);
            out.write(length);
        }
        out.write(rInt);
        out.write(sInt);
        return out.toByteArray();
    }

    private static byte[] derInteger(byte[] value) throws IOException {
        int offset = 0;
        while (offset < value.length - 1 && value[offset] == 0) offset++;
        byte[] trimmed = Arrays.copyOfRange(value, offset, value.length);
        boolean negative = (trimmed[0] & 0x80) != 0;
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        out.write(0x02);
        int length = trimmed.length + (negative ? 1 : 0);
        out.write(length);
        if (negative) out.write(0);
        out.write(trimmed);
        return out.toByteArray();
    }

    /** Must be called with lock held. */
    private String decideLocked(JSONObject manifest) {
        SharedPreferences p = prefs();
        String storedActiveId = p.getString("activeId", "");
        String storedActivePath = p.getString("activePath", "");
        File activeDir = pathFile(storedActivePath);
        boolean activeUsable =
            !storedActiveId.isEmpty() && isUsableBundle(activeDir, storedActiveId);
        String activeId = activeUsable ? storedActiveId : "";
        String pendingId = p.getString("pendingId", "");
        boolean pendingReady = activeUsable && !pendingId.isEmpty() && pendingId.equals(activeId);
        String manifestId = manifest.optString("bundleId", "");

        if (manifestId.equals(activeUsable ? activeId : bundledId())) {
            return pendingReady ? "ready" : "up-to-date";
        }
        int currentBuild = bundledBuildNumber();
        if (activeUsable) {
            JSONObject activeManifest = readBundleManifest(activeDir);
            if (activeManifest != null) {
                currentBuild = activeManifest.optInt("buildNumber", currentBuild);
            }
        }
        if (manifest.optInt("buildNumber", 0) <= currentBuild) return "up-to-date";
        if (failedIds().contains(manifestId)) return "rolled-back";
        if (pendingReady) return "ready";
        if (manifest.optInt("dbVersion", -1) != bundledDbVersion()) return "needs-app-update";
        if (manifest.optInt("minBridge", 0) > BRIDGE_VERSION) return "needs-app-update";
        if (manifest.optInt("minNativeVersionCode", 0) > versionCode()) return "needs-app-update";
        return "available";
    }

    private static void checkCancelled(Op op) throws OtaException {
        if (op.cancelled.get()) throw new OtaException("CANCELLED", "Update was cancelled");
    }

    // --------------------------------------------------------------- stage

    private void stageBundle(Op op, JSONObject manifest) throws OtaException {
        File staging = null;
        File zip = null;
        try {
            awaitBootPrune(op);
            checkCancelled(op);
            String bundleId = manifest.optString("bundleId", "");
            String url = manifest.optString("url", "");
            String expectedSha = manifest.optString("sha256", "");
            int expectedBytes = manifest.optInt("bytes", 0);
            if (failedIds().contains(bundleId)) {
                throw new OtaException("ROLLED_BACK", "Bundle was rolled back earlier");
            }

            try {
                zip = File.createTempFile("web-bundle-", ".zip", context.getCacheDir());
            } catch (IOException ex) {
                throw new OtaException("INSTALL_FAILED", "Could not create temp file");
            }
            MessageDigest digest;
            try {
                digest = MessageDigest.getInstance("SHA-256");
            } catch (Exception ex) {
                throw new OtaException("INSTALL_FAILED", "Could not hash bundle");
            }
            long downloaded;
            try {
                downloaded = downloadTo(op, new URL(url), zip, digest, expectedBytes);
            } catch (OtaException ex) {
                throw ex;
            } catch (IOException ex) {
                if (op.cancelled.get()) {
                    throw new OtaException("CANCELLED", "Update was cancelled");
                }
                throw new OtaException("DOWNLOAD_FAILED", "Could not download bundle: " + ex.getMessage());
            }
            checkCancelled(op);
            if (downloaded != expectedBytes) {
                throw new OtaException("SIZE_MISMATCH", "Bundle size mismatch");
            }
            String actualSha = hex(digest.digest());
            if (!actualSha.equalsIgnoreCase(expectedSha)) {
                throw new OtaException("SHA_MISMATCH", "Bundle checksum mismatch");
            }

            staging = new File(bundlesDir(), bundleId + "." + UUID.randomUUID() + ".staging");
            if (!staging.mkdirs()) {
                throw new OtaException("INSTALL_FAILED", "Could not create staging directory");
            }
            try {
                unzip(op, zip, staging);
            } catch (OtaException ex) {
                throw ex;
            } catch (IOException ex) {
                if (op.cancelled.get()) {
                    throw new OtaException("CANCELLED", "Update was cancelled");
                }
                throw new OtaException("INVALID_BUNDLE", "Could not extract bundle: " + ex.getMessage());
            }
            try {
                ensureCoreData(op, staging);
            } catch (OtaException ex) {
                throw ex;
            } catch (IOException ex) {
                if (op.cancelled.get()) {
                    throw new OtaException("CANCELLED", "Update was cancelled");
                }
                throw new OtaException("INSTALL_FAILED", "Could not install core dictionary: " + ex.getMessage());
            }
            checkCancelled(op);
            if (!new File(staging, "index.html").isFile()) {
                throw new OtaException("INVALID_BUNDLE", "Bundle has no index.html");
            }
            JSONObject stagedManifest = readBundleManifest(staging);
            if (!manifestMatches(manifest, stagedManifest)) {
                throw new OtaException("INCOMPATIBLE", "Bundle manifest does not match the signed manifest");
            }

            File target = bundleDir(bundleId);
            if (!isInsideBundlesDir(target)) {
                throw new OtaException("INVALID_ARGS", "Invalid bundle destination");
            }
            synchronized (lock) {
                checkCancelled(op);
                if (op.epoch != stateEpoch) {
                    throw new OtaException("CANCELLED", "Update was cancelled");
                }
                if (failedIds().contains(bundleId)) {
                    throw new OtaException("ROLLED_BACK", "Bundle was rolled back earlier");
                }
                deleteRecursive(target);
                if (!staging.renameTo(target)) {
                    throw new OtaException("INSTALL_FAILED", "Could not move bundle into place");
                }
                staging = null;
                activateLocked(bundleId, target, false);
            }
        } catch (OtaException ex) {
            throw ex;
        } catch (Exception ex) {
            if (op.cancelled.get() || op.epoch != stateEpoch) {
                throw new OtaException("CANCELLED", "Update was cancelled");
            }
            throw new OtaException("INSTALL_FAILED", "Could not install bundle: " + ex.getMessage());
        } finally {
            if (staging != null) deleteRecursive(staging);
            if (zip != null) zip.delete();
        }
    }

    /** Must be called with lock held. */
    private void activateLocked(String bundleId, File dir, boolean reload) throws OtaException {
        SharedPreferences p = prefs();
        String currentPath = p.getString("activePath", "");
        String currentId = p.getString("activeId", "");
        String pendingId = p.getString("pendingId", "");
        boolean currentPending = !pendingId.isEmpty() && pendingId.equals(currentId);
        SharedPreferences.Editor editor = p.edit();
        if (
            !currentPath.isEmpty() &&
            !currentPath.equals(dir.getAbsolutePath()) &&
            !currentPending &&
            isUsableBundle(pathFile(currentPath), currentId)
        ) {
            editor.putString("previousId", currentId).putString("previousPath", currentPath);
        }
        editor
            .putString("activeId", bundleId)
            .putString("activePath", dir.getAbsolutePath())
            .putString("pendingId", bundleId)
            .putInt("pendingAttempts", reload ? 1 : 0)
            .commit();
        // The persisted Capacitor server path is only switched when the
        // process next boots or the user taps Restart, so same-process
        // Activity recreation cannot silently serve an unapplied bundle.
    }

    private boolean manifestMatches(JSONObject signed, JSONObject staged) {
        if (staged == null) return false;
        String[] stringFields = { "bundleId", "version", "gitSha", "builtAt" };
        for (String field : stringFields) {
            if (!signed.optString(field, "").equals(staged.optString(field, ""))) return false;
        }
        String[] intFields = {
            "schema",
            "buildNumber",
            "minBridge",
            "minNativeVersionCode",
            "dbVersion",
        };
        for (String field : intFields) {
            if (signed.optInt(field, -1) != staged.optInt(field, -2)) return false;
        }
        return true;
    }

    private void ensureCoreData(Op op, File staging) throws IOException, OtaException {
        checkCancelled(op);
        File dataDir = new File(staging, "data");
        if (!dataDir.exists() && !dataDir.mkdirs()) {
            throw new IOException("Could not create " + dataDir);
        }
        File destJson = new File(dataDir, "ecdict-core.json");
        File destGz = new File(dataDir, "ecdict-core.json.gz");
        if (
            (destJson.isFile() && destJson.length() > 0) ||
            (destGz.isFile() && destGz.length() > 0)
        ) {
            return;
        }

        String activeId = prefs().getString("activeId", "");
        String activePath = prefs().getString("activePath", "");
        File activeDir = pathFile(activePath);
        if (!activeId.isEmpty() && isUsableBundle(activeDir, activeId)) {
            File activeData = new File(activeDir, "data");
            File activeJson = new File(activeData, "ecdict-core.json");
            if (activeJson.isFile() && activeJson.length() > 0) {
                if (linkOrCopy(op, activeJson, destJson)) return;
            }
            File activeGz = new File(activeData, "ecdict-core.json.gz");
            if (activeGz.isFile() && activeGz.length() > 0) {
                if (linkOrCopy(op, activeGz, destGz)) return;
            }
        }

        checkCancelled(op);
        // Android asset packaging decompresses .gz and strips the suffix, so
        // release APKs ship public/data/ecdict-core.json. Newer/older toolchains
        // may still expose the .gz variant.
        try {
            copyAssetToFile(op, "public/data/ecdict-core.json", destJson);
            return;
        } catch (IOException ignoredJson) {
            checkCancelled(op);
        }
        try {
            copyAssetToFile(op, "public/data/ecdict-core.json.gz", destGz);
            return;
        } catch (IOException ignoredGz) {
            checkCancelled(op);
            throw new IOException("Core dictionary asset is missing");
        }
    }

    private void copyAssetToFile(Op op, String assetPath, File target) throws IOException, OtaException {
        InputStream raw = context.getAssets().open(assetPath);
        writeSynced(op, raw, target);
    }

    private static void writeSynced(Op op, InputStream raw, File target) throws IOException, OtaException {
        try (InputStream in = new BufferedInputStream(raw)) {
            FileOutputStream fos = new FileOutputStream(target);
            boolean ok = false;
            try (BufferedOutputStream out = new BufferedOutputStream(fos)) {
                copyStream(op, in, out);
                out.flush();
                fos.getFD().sync();
                ok = true;
            } finally {
                if (!ok) target.delete();
            }
        }
    }

    /**
     * Share the core dictionary by hard link so each bundle does not carry a
     * second uncompressed copy. Falls back to a durable copy if linking fails.
     */
    private boolean linkOrCopy(Op op, File source, File target) throws OtaException {
        checkCancelled(op);
        try {
            Files.createLink(target.toPath(), source.toPath());
            return true;
        } catch (Exception ignored) {
            // Fall through to a regular copy.
        }
        try (InputStream raw = new FileInputStream(source)) {
            writeSynced(op, raw, target);
            return true;
        } catch (IOException ex) {
            if (op.cancelled.get()) throw new OtaException("CANCELLED", "Update was cancelled");
            return false;
        }
    }

    private static void copyStream(Op op, InputStream in, OutputStream out) throws IOException, OtaException {
        byte[] buffer = new byte[16384];
        int read;
        while ((read = in.read(buffer)) != -1) {
            checkCancelled(op);
            out.write(buffer, 0, read);
        }
    }

    private long downloadTo(
        Op op,
        URL url,
        File target,
        MessageDigest digest,
        int expectedBytes
    ) throws IOException, OtaException {
        URL current = url;
        for (int hop = 0; hop <= 5; hop++) {
            checkCancelled(op);
            HttpURLConnection connection = (HttpURLConnection) current.openConnection();
            op.connection = connection;
            try {
                checkCancelled(op);
                connection.setConnectTimeout(15000);
                connection.setReadTimeout(30000);
                connection.setInstanceFollowRedirects(false);
                connection.setRequestProperty("Cache-Control", "no-store");
                int status;
                try {
                    status = connection.getResponseCode();
                } catch (IOException ex) {
                    if (op.cancelled.get()) {
                        throw new OtaException("CANCELLED", "Update was cancelled");
                    }
                    throw ex;
                }
                if (
                    status == 301 ||
                    status == 302 ||
                    status == 303 ||
                    status == 307 ||
                    status == 308
                ) {
                    checkCancelled(op);
                    String location = connection.getHeaderField("Location");
                    if (location == null || location.isEmpty()) {
                        throw new IOException("redirect without location");
                    }
                    URL next = new URL(current, location);
                    if (!isAllowedRemote(next) || !isAllowedBundleUrl(next)) {
                        throw new IOException("redirected to a disallowed URL");
                    }
                    current = next;
                    continue;
                }
                if (status != HttpURLConnection.HTTP_OK) throw new IOException("HTTP " + status);
                long total = 0;
                long deadline = System.currentTimeMillis() + 120_000L;
                try (
                    InputStream in = new BufferedInputStream(connection.getInputStream());
                    OutputStream out = new BufferedOutputStream(new FileOutputStream(target))
                ) {
                    byte[] buffer = new byte[16384];
                    int read;
                    while ((read = in.read(buffer)) != -1) {
                        checkCancelled(op);
                        if (System.currentTimeMillis() > deadline) {
                            throw new IOException("download timed out");
                        }
                        total += read;
                        if (total > MAX_DOWNLOAD_BYTES || total > expectedBytes) {
                            throw new IOException("bundle is larger than declared");
                        }
                        digest.update(buffer, 0, read);
                        out.write(buffer, 0, read);
                    }
                }
                return total;
            } catch (IOException ex) {
                if (op.cancelled.get()) {
                    throw new OtaException("CANCELLED", "Update was cancelled");
                }
                throw ex;
            } finally {
                connection.disconnect();
                if (op.connection == connection) op.connection = null;
            }
        }
        throw new IOException("too many redirects");
    }

    private void unzip(Op op, File zip, File dest) throws IOException, OtaException {
        long total = 0;
        int entries = 0;
        try (ZipInputStream zin = new ZipInputStream(new BufferedInputStream(new FileInputStream(zip)))) {
            ZipEntry entry;
            while ((entry = zin.getNextEntry()) != null) {
                checkCancelled(op);
                entries++;
                if (entries > 5000) throw new IOException("Too many files in bundle");
                String name = entry.getName().replace('\\', '/');
                if (name.startsWith("/") || name.contains("../") || name.equals("..")) {
                    throw new IOException("Unsafe path in bundle");
                }
                File outFile = new File(dest, name);
                String canonicalDest = dest.getCanonicalPath();
                if (
                    !outFile.getCanonicalPath().startsWith(canonicalDest + File.separator) &&
                    !outFile.getCanonicalPath().equals(canonicalDest)
                ) {
                    throw new IOException("Unsafe path in bundle");
                }
                if (entry.isDirectory()) {
                    outFile.mkdirs();
                    continue;
                }
                File parent = outFile.getParentFile();
                if (parent != null && !parent.exists()) parent.mkdirs();
                FileOutputStream fos = new FileOutputStream(outFile);
                boolean ok = false;
                try (BufferedOutputStream out = new BufferedOutputStream(fos)) {
                    byte[] buffer = new byte[16384];
                    int read;
                    while ((read = zin.read(buffer)) != -1) {
                        checkCancelled(op);
                        total += read;
                        if (total > MAX_UNZIPPED_BYTES) throw new IOException("Bundle is too large");
                        out.write(buffer, 0, read);
                    }
                    out.flush();
                    fos.getFD().sync();
                    ok = true;
                } finally {
                    if (!ok) outFile.delete();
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

    // ------------------------------------------------------ lifecycle calls

    /** Returns true while the serving bundle still needs its healthy mark. */
    boolean markHealthy(String servedPath) {
        synchronized (lock) {
            if (isFdroidInstall()) return false;
            SharedPreferences p = prefs();
            String activeId = p.getString("activeId", "");
            String pendingId = p.getString("pendingId", "");
            String activePath = p.getString("activePath", "");
            boolean servingPending =
                servedPath != null && !servedPath.isEmpty() && servedPath.equals(activePath);
            if (!activeId.isEmpty() && activeId.equals(pendingId) && servingPending) {
                p.edit().remove("pendingId").putInt("pendingAttempts", 0).commit();
                setPersistedServerPath(isSafeBundlePath(activePath) ? activePath : null);
                pruneBundles(activeId, p.getString("previousId", ""), currentOp != null);
            }
            String nextPending = p.getString("pendingId", "");
            String nextActive = p.getString("activeId", "");
            return !nextActive.isEmpty() && nextActive.equals(nextPending);
        }
    }

    String restartPending(String servedPath) throws OtaException {
        synchronized (lock) {
            SharedPreferences p = prefs();
            String activeId = p.getString("activeId", "");
            String pendingId = p.getString("pendingId", "");
            if (activeId.isEmpty() || pendingId.isEmpty() || !pendingId.equals(activeId)) {
                return null;
            }
            if (failedIds().contains(activeId)) {
                throw new OtaException("ROLLED_BACK", "Bundle was rolled back earlier");
            }
            File dir = bundleDir(activeId);
            if (!isUsableBundle(dir, activeId)) {
                throw new OtaException("NOT_STAGED", "Bundle is not installed or incompatible");
            }
            String path = dir.getAbsolutePath();
            if (servedPath != null && !servedPath.isEmpty() && servedPath.equals(path)) {
                // Already serving the pending bundle; do not grant a new attempt.
                return null;
            }
            if (p.getInt("pendingAttempts", 0) < 1) {
                p.edit().putInt("pendingAttempts", 1).commit();
            }
            setPersistedServerPath(path);
            return path;
        }
    }

    void reset() {
        synchronized (lock) {
            stateEpoch++;
            if (currentOp != null) currentOp.cancel();
            SharedPreferences p = prefs();
            String activeId = p.getString("activeId", "");
            String failed = addFailedTo(p.getString("failedIds", ""), activeId);
            if (currentOp != null && currentOp.targetBundleId != null) {
                failed = addFailedTo(failed, currentOp.targetBundleId);
            }
            SharedPreferences.Editor editor = p.edit();
            editor
                .putString("failedIds", failed)
                .remove("activeId")
                .remove("activePath")
                .remove("previousId")
                .remove("previousPath")
                .remove("pendingId")
                .putInt("pendingAttempts", 0)
                .remove("lastCheckedAt")
                .remove("retryAfter")
                .commit();
            setPersistedServerPath(null);
            pruneBundles("", "", currentOp != null);
        }
    }

    private void pruneBundles(String activeId, String previousId, boolean skipStaging) {
        File[] children = bundlesDir().listFiles();
        if (children == null) return;
        for (File child : children) {
            String name = child.getName();
            if (name.endsWith(".staging")) {
                if (!skipStaging) deleteRecursive(child);
                continue;
            }
            if (!name.equals(activeId) && !name.equals(previousId)) {
                deleteRecursive(child);
            }
        }
    }
}
