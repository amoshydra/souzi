package com.amoshydra.souzi;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.util.Base64;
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
import java.nio.file.Files;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.PublicKey;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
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
    public static final int BRIDGE_VERSION = 1;
    private static final String OTA_KEY_ID = "ota-1";
    private static final String BUNDLE_ID_PATTERN = "[A-Za-z0-9][A-Za-z0-9_-]*";
    private static final String OTA_PUBLIC_KEY_SPKI_B64 =
        "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEDWrtt+k/LNoPw5XUJbkpnXdR4zk07OC1KvIDAknIgrnSJl1rpCUgSPkBWUOvgXYtKNXDFXrvzLXcw/GCHoNXZg==";
    private static final String BUNDLE_ENDPOINT = "https://amoshydra.github.io/souzi/android/latest.json";
    private static final int MAX_FAILED_IDS = 10;

    private final Object bundleLock = new Object();
    private final AtomicBoolean stagingInFlight = new AtomicBoolean(false);
    private volatile boolean cancelRequested = false;
    private volatile HttpURLConnection activeConnection = null;

    private SharedPreferences state() {
        return getContext().getSharedPreferences(STATE_PREFS, Context.MODE_PRIVATE);
    }

    private SharedPreferences webViewPrefs() {
        return getContext().getSharedPreferences(WEBVIEW_PREFS, Context.MODE_PRIVATE);
    }

    private File bundlesDir() {
        File dir = new File(getContext().getNoBackupFilesDir(), BUNDLE_DIR);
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

    private JSONObject bundledManifest() {
        try (InputStream in = getContext().getAssets().open(MANIFEST_ASSET)) {
            return new JSONObject(readString(in));
        } catch (Exception ex) {
            return new JSONObject();
        }
    }

    private String bundledId() {
        return bundledManifest().optString("bundleId", "builtin");
    }

    private int bundledDbVersion() {
        return bundledManifest().optInt("dbVersion", -1);
    }

    private String bundledBuiltAt() {
        return bundledManifest().optString("builtAt", "");
    }

    private int currentBuildNumber() {
        int bundled = bundledManifest().optInt("buildNumber", 0);
        SharedPreferences prefs = state();
        String activeId = prefs.getString("activeId", "");
        String activePath = prefs.getString("activePath", "");
        if (!activeId.isEmpty() && !activePath.isEmpty()) {
            File dir = new File(activePath);
            if (isUsableBundle(dir, activeId)) {
                JSONObject manifest = readBundleManifest(dir);
                if (manifest != null) return manifest.optInt("buildNumber", bundled);
            }
        }
        return bundled;
    }

    private JSONObject readBundleManifest(File dir) {
        File file = new File(dir, "web-bundle.json");
        if (!file.isFile()) return null;
        try (InputStream in = new FileInputStream(file)) {
            return new JSONObject(readString(in));
        } catch (Exception ex) {
            return null;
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

    private String readString(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[4096];
        int read;
        while ((read = in.read(buffer)) != -1) out.write(buffer, 0, read);
        return out.toString(StandardCharsets.UTF_8.name());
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

    private File bundleDir(String bundleId) {
        return new File(bundlesDir(), bundleId);
    }

    private boolean isInsideBundlesDir(File file) throws IOException {
        File parent = file.getCanonicalFile().getParentFile();
        return parent != null && parent.equals(bundlesDir().getCanonicalFile());
    }

    @PluginMethod
    public void getState(PluginCall call) {
        SharedPreferences prefs = state();
        String activeId = prefs.getString("activeId", "");
        String activePath = prefs.getString("activePath", "");
        JSONObject bundled = bundledManifest();
        boolean activePathSafe = false;
        try {
            activePathSafe = !activePath.isEmpty() && isInsideBundlesDir(new File(activePath));
        } catch (IOException ignored) {
            activePathSafe = false;
        }
        JSONObject activeManifest =
            activeId.isEmpty() || !activePathSafe ? null : readBundleManifest(new File(activePath));
        JSObject result = new JSObject();
        result.put("activeId", activeId);
        result.put("activePath", activePathSafe ? activePath : "");
        result.put("previousId", prefs.getString("previousId", ""));
        result.put("pendingId", prefs.getString("pendingId", ""));
        result.put("bundledId", bundled.optString("bundleId", "builtin"));
        result.put("bundledVersion", bundled.optString("version", ""));
        result.put("bundledSha", bundled.optString("gitSha", ""));
        result.put("bundledDbVersion", bundled.optInt("dbVersion", -1));
        result.put("bundledBuiltAt", bundled.optString("builtAt", ""));
        result.put("bundledBuildNumber", bundled.optInt("buildNumber", 0));
        result.put(
            "activeBuiltAt",
            activeManifest == null ? "" : activeManifest.optString("builtAt", "")
        );
        result.put(
            "activeBuildNumber",
            activeManifest == null ? 0 : activeManifest.optInt("buildNumber", 0)
        );
        result.put("bridgeVersion", BRIDGE_VERSION);
        result.put("nativeVersionCode", versionCode());
        JSONArray failed = new JSArray();
        for (String id : failedIds()) failed.put(id);
        result.put("failedIds", failed);
        result.put("endpoint", BUNDLE_ENDPOINT);
        result.put("disabled", isFdroidInstall());
        call.resolve(result);
    }

    private List<String> failedIds() {
        List<String> ids = new ArrayList<>();
        String raw = state().getString("failedIds", "");
        if (!raw.isEmpty()) ids.addAll(Arrays.asList(raw.split(",")));
        return ids;
    }

    private void addFailed(String id) {
        if (id == null || id.isEmpty()) return;
        List<String> ids = failedIds();
        ids.remove(id);
        ids.add(id);
        while (ids.size() > MAX_FAILED_IDS) ids.remove(0);
        state().edit().putString("failedIds", String.join(",", ids)).apply();
    }

    @PluginMethod
    public void stage(PluginCall call) {
        if (isFdroidInstall()) {
            call.reject("Updates are handled by F-Droid", "DISABLED");
            return;
        }
        JSObject manifest = call.getObject("manifest");
        if (manifest == null) {
            call.reject("Missing bundle manifest", "INVALID_ARGS");
            return;
        }
        String bundleId = manifest.optString("bundleId", "");
        String url = manifest.optString("url", "");
        String expectedSha = manifest.optString("sha256", "");
        int expectedBytes = manifest.optInt("bytes", 0);
        int schema = manifest.optInt("schema", 0);
        int buildNumber = manifest.optInt("buildNumber", 0);
        int minBridge = manifest.optInt("minBridge", -1);
        int minNative = manifest.optInt("minNativeVersionCode", -1);
        int dbVersion = manifest.optInt("dbVersion", -1);
        String version = manifest.optString("version", "");
        String gitSha = manifest.optString("gitSha", "");
        String builtAt = manifest.optString("builtAt", "");
        if (
            bundleId.isEmpty() ||
            !bundleId.matches(BUNDLE_ID_PATTERN) ||
            url.isEmpty() ||
            expectedSha.isEmpty() ||
            version.isEmpty() ||
            gitSha.isEmpty() ||
            builtAt.isEmpty() ||
            buildNumber < 1 ||
            expectedBytes <= 0 ||
            expectedBytes > MAX_DOWNLOAD_BYTES
        ) {
            call.reject("Invalid bundle fields", "INVALID_ARGS");
            return;
        }
        if (schema != 1) {
            call.reject("Unsupported bundle schema", "INCOMPATIBLE");
            return;
        }
        if (minBridge < 0 || minBridge > BRIDGE_VERSION) {
            call.reject("Bundle needs a newer app bridge", "NEEDS_APP_UPDATE");
            return;
        }
        if (minNative < 0 || minNative > versionCode()) {
            call.reject("Bundle needs a newer app version", "NEEDS_APP_UPDATE");
            return;
        }
        if (dbVersion != bundledDbVersion()) {
            call.reject("Bundle data schema does not match the app", "INCOMPATIBLE");
            return;
        }
        if (buildNumber < currentBuildNumber()) {
            call.reject("Bundle is older than the current build", "STALE");
            return;
        }
        if (!isValidSha256(expectedSha)) {
            call.reject("Invalid checksum", "INVALID_ARGS");
            return;
        }
        if (!OTA_KEY_ID.equals(manifest.optString("keyId", "")) || !verifyManifestSignature(manifest)) {
            call.reject("Manifest signature is invalid", "INVALID_SIGNATURE");
            return;
        }
        if (failedIds().contains(bundleId)) {
            call.reject("Bundle was rolled back earlier", "ROLLED_BACK");
            return;
        }
        URL remote;
        try {
            remote = new URL(url);
        } catch (Exception ex) {
            call.reject("Invalid bundle URL", "INVALID_ARGS");
            return;
        }
        if (!isAllowedRemote(remote) || !isAllowedBundleUrl(remote)) {
            call.reject("Bundle host is not allowed", "INVALID_HOST");
            return;
        }
        synchronized (bundleLock) {
            if (stagingInFlight.get()) {
                call.reject("Another update is already downloading", "BUSY");
                return;
            }
            cleanStagingDirs();
            cancelRequested = false;
            stagingInFlight.set(true);
        }
        final int bytes = expectedBytes;
        final String manifestJson = manifest.toString();
        final int epoch = state().getInt("epoch", 0);
        // Keep the download off Capacitor's shared plugin thread so streaming
        // and speech calls are not blocked while a bundle downloads.
        new Thread(
            () -> stageBundle(call, remote, manifestJson, expectedSha, bytes, epoch),
            "souzi-web-bundle-stage"
        ).start();
    }

    private void resolveFromWorker(PluginCall call, JSObject result) {
        if (getBridge() != null) {
            getBridge().executeOnMainThread(() -> call.resolve(result));
        } else {
            call.resolve(result);
        }
    }

    private void rejectFromWorker(PluginCall call, String message, String code) {
        if (getBridge() != null) {
            getBridge().executeOnMainThread(() -> call.reject(message, code));
        } else {
            call.reject(message, code);
        }
    }

    private void cleanStagingDirs() {
        File[] children = bundlesDir().listFiles();
        if (children == null) return;
        for (File child : children) {
            if (child.getName().endsWith(".staging")) deleteRecursive(child);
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

    private boolean verifyManifestSignature(JSObject manifest) {
        try {
            byte[] raw = Base64.decode(manifest.optString("signature", ""), Base64.DEFAULT);
            if (raw.length != 64) return false;
            byte[] der = p1363ToDer(raw);
            byte[] keyBytes = Base64.decode(OTA_PUBLIC_KEY_SPKI_B64, Base64.DEFAULT);
            PublicKey key = KeyFactory.getInstance("EC").generatePublic(
                new X509EncodedKeySpec(keyBytes)
            );
            Signature verifier = Signature.getInstance("SHA256withECDSA");
            verifier.initVerify(key);
            verifier.update(canonicalManifest(manifest).getBytes(StandardCharsets.UTF_8));
            return verifier.verify(der);
        } catch (Exception ex) {
            return false;
        }
    }

    private static String canonicalManifest(JSObject m) {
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

    private boolean isFdroidInstall() {
        try {
            PackageManager pm = getContext().getPackageManager();
            String installer;
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                installer = pm.getInstallSourceInfo(getContext().getPackageName()).getInstallingPackageName();
            } else {
                installer = pm.getInstallerPackageName(getContext().getPackageName());
            }
            return "org.fdroid.fdroid".equals(installer) || "org.fdroid.basic".equals(installer);
        } catch (Exception ex) {
            return false;
        }
    }

    @PluginMethod
    public void getNetworkStatus(PluginCall call) {
        JSObject result = new JSObject();
        try {
            ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(
                Context.CONNECTIVITY_SERVICE
            );
            Network network = cm == null ? null : cm.getActiveNetwork();
            NetworkCapabilities caps = network == null ? null : cm.getNetworkCapabilities(network);
            boolean online = caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
            boolean notMetered = caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED);
            boolean wifi = caps != null && (
                caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
                caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) ||
                (caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) && notMetered)
            );
            boolean metered = caps != null && !notMetered;
            result.put("online", online);
            result.put("wifi", wifi);
            result.put("metered", metered);
        } catch (Exception ex) {
            result.put("online", false);
            result.put("wifi", false);
            result.put("metered", true);
        }
        call.resolve(result);
    }

    private void stageBundle(PluginCall call, URL remote, String manifestJson, String expectedSha, int expectedBytes, int epoch) {
        File staging = null;
        File zip = null;
        try {
            JSONObject manifest = new JSONObject(manifestJson);
            String bundleId = manifest.optString("bundleId", "");
            if (failedIds().contains(bundleId)) {
                rejectFromWorker(call, "Bundle was rolled back earlier", "ROLLED_BACK");
                return;
            }

            if (cancelRequested || state().getInt("epoch", 0) != epoch) {
                rejectFromWorker(call, "Update was cancelled", "CANCELLED");
                return;
            }
            File cacheDir = getContext().getCacheDir();
            zip = File.createTempFile("web-bundle-", ".zip", cacheDir);
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            long downloaded = downloadTo(remote, zip, digest, expectedBytes);
            if (cancelRequested || state().getInt("epoch", 0) != epoch) {
                rejectFromWorker(call, "Update was cancelled", "CANCELLED");
                return;
            }
            if (downloaded != expectedBytes) {
                rejectFromWorker(call, "Bundle size mismatch", "SIZE_MISMATCH");
                return;
            }
            String actualSha = hex(digest.digest());
            if (!actualSha.equalsIgnoreCase(expectedSha)) {
                rejectFromWorker(call, "Bundle checksum mismatch", "SHA_MISMATCH");
                return;
            }

            staging = new File(bundlesDir(), bundleId + "." + UUID.randomUUID() + ".staging");
            if (!staging.mkdirs()) {
                rejectFromWorker(call, "Could not create staging directory", "INSTALL_FAILED");
                return;
            }
            unzip(zip, staging);
            ensureCoreData(staging);
            if (!new File(staging, "index.html").isFile()) {
                rejectFromWorker(call, "Bundle has no index.html", "INVALID_BUNDLE");
                return;
            }
            JSONObject stagedManifest = readBundleManifest(staging);
            if (!manifestMatches(manifest, stagedManifest)) {
                rejectFromWorker(call, "Bundle manifest does not match the signed manifest", "INCOMPATIBLE");
                return;
            }

            File target = bundleDir(bundleId);
            if (!isInsideBundlesDir(target)) {
                rejectFromWorker(call, "Invalid bundle destination", "INVALID_ARGS");
                return;
            }
            synchronized (bundleLock) {
                if (state().getInt("epoch", 0) != epoch) {
                    rejectFromWorker(call, "Update was cancelled by a reset", "CANCELLED");
                    return;
                }
                if (failedIds().contains(bundleId)) {
                    rejectFromWorker(call, "Bundle was rolled back earlier", "ROLLED_BACK");
                    return;
                }
                deleteRecursive(target);
                if (!staging.renameTo(target)) {
                    rejectFromWorker(call, "Could not move bundle into place", "INSTALL_FAILED");
                    return;
                }
                staging = null;
            }

            JSObject result = new JSObject();
            result.put("bundleId", bundleId);
            result.put("path", target.getAbsolutePath());
            result.put("bytes", downloaded);
            result.put("sha256", actualSha);
            resolveFromWorker(call, result);
        } catch (Exception ex) {
            if (cancelRequested || state().getInt("epoch", 0) != epoch) {
                rejectFromWorker(call, "Update was cancelled", "CANCELLED");
            } else {
                rejectFromWorker(call, "Could not download bundle: " + ex.getMessage(), "DOWNLOAD_FAILED");
            }
        } finally {
            activeConnection = null;
            if (staging != null) deleteRecursive(staging);
            if (zip != null) zip.delete();
            stagingInFlight.set(false);
        }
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

    private void ensureCoreData(File staging) throws IOException {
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

        String activeId = state().getString("activeId", "");
        String activePath = state().getString("activePath", "");
        if (!activeId.isEmpty() && !activePath.isEmpty()) {
            File activeDir = new File(activePath);
            if (isUsableBundle(activeDir, activeId)) {
                File activeData = new File(activeDir, "data");
                File activeJson = new File(activeData, "ecdict-core.json");
                if (activeJson.isFile() && activeJson.length() > 0) {
                    if (linkOrCopy(activeJson, destJson)) return;
                }
                File activeGz = new File(activeData, "ecdict-core.json.gz");
                if (activeGz.isFile() && activeGz.length() > 0) {
                    if (linkOrCopy(activeGz, destGz)) return;
                }
            }
        }

        // Android asset packaging decompresses .gz and strips the suffix, so
        // release APKs ship public/data/ecdict-core.json. Newer/older toolchains
        // may still expose the .gz variant.
        try {
            copyAssetToFile("public/data/ecdict-core.json", destJson);
            return;
        } catch (IOException ignoredJson) {
            // Try the compressed asset name below.
        }
        try {
            copyAssetToFile("public/data/ecdict-core.json.gz", destGz);
            return;
        } catch (IOException ignoredGz) {
            throw new IOException("Core dictionary asset is missing");
        }
    }

    private void copyAssetToFile(String assetPath, File target) throws IOException {
        InputStream raw = getContext().getAssets().open(assetPath);
        writeSynced(raw, target);
    }

    private static void writeSynced(InputStream raw, File target) throws IOException {
        try (InputStream in = new BufferedInputStream(raw)) {
            FileOutputStream fos = new FileOutputStream(target);
            boolean ok = false;
            try (BufferedOutputStream out = new BufferedOutputStream(fos)) {
                copyStream(in, out);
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
    private boolean linkOrCopy(File source, File target) {
        try {
            Files.createLink(target.toPath(), source.toPath());
            return true;
        } catch (Exception ignored) {
            // Fall through to a regular copy.
        }
        try {
            copyOneFile(source, target);
            return true;
        } catch (IOException ex) {
            return false;
        }
    }

    private static void copyOneFile(File source, File target) throws IOException {
        try (InputStream raw = new FileInputStream(source)) {
            writeSynced(raw, target);
        }
    }

    private static void copyStream(InputStream in, OutputStream out) throws IOException {
        byte[] buffer = new byte[16384];
        int read;
        while ((read = in.read(buffer)) != -1) out.write(buffer, 0, read);
    }

    private long downloadTo(URL url, File target, MessageDigest digest, int expectedBytes) throws IOException {
        URL current = url;
        for (int hop = 0; hop <= 5; hop++) {
            if (cancelRequested) throw new IOException("cancelled");
            HttpURLConnection connection = (HttpURLConnection) current.openConnection();
            activeConnection = connection;
            connection.setConnectTimeout(15000);
            connection.setReadTimeout(30000);
            connection.setInstanceFollowRedirects(false);
            connection.setRequestProperty("Cache-Control", "no-store");
            int status;
            try {
                status = connection.getResponseCode();
            } catch (IOException ex) {
                connection.disconnect();
                activeConnection = null;
                throw ex;
            }
            if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308) {
                if (cancelRequested) {
                    connection.disconnect();
                    activeConnection = null;
                    throw new IOException("cancelled");
                }
                String location = connection.getHeaderField("Location");
                connection.disconnect();
                activeConnection = null;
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
            if (status != HttpURLConnection.HTTP_OK) {
                connection.disconnect();
                throw new IOException("HTTP " + status);
            }
            long total = 0;
            long deadline = System.currentTimeMillis() + 120_000L;
            try (InputStream in = new BufferedInputStream(connection.getInputStream());
                 OutputStream out = new BufferedOutputStream(new FileOutputStream(target))) {
                byte[] buffer = new byte[16384];
                int read;
                while ((read = in.read(buffer)) != -1) {
                    if (cancelRequested) throw new IOException("cancelled");
                    if (System.currentTimeMillis() > deadline) {
                        throw new IOException("download timed out");
                    }
                    total += read;
                    if (total > MAX_DOWNLOAD_BYTES || total > expectedBytes + 1) {
                        throw new IOException("bundle is larger than declared");
                    }
                    digest.update(buffer, 0, read);
                    out.write(buffer, 0, read);
                }
            } finally {
                connection.disconnect();
                if (activeConnection == connection) activeConnection = null;
            }
            return total;
        }
        throw new IOException("too many redirects");
    }

    private boolean isAllowedRemote(URL remote) {
        if (!"https".equals(remote.getProtocol())) return false;
        String host = remote.getHost();
        if (ALLOWED_HOST.equals(host)) return true;
        boolean debuggable =
            (getContext().getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        return debuggable && ("localhost".equals(host) || "127.0.0.1".equals(host) || "10.0.2.2".equals(host));
    }

    private boolean isAllowedBundleUrl(URL remote) {
        if (ALLOWED_HOST.equals(remote.getHost())) {
            if (remote.getPort() != -1 && remote.getPort() != 443) return false;
            String path = remote.getPath();
            return path.startsWith("/souzi/android/bundles/") && path.endsWith(".zip");
        }
        return true;
    }

    private void unzip(File zip, File dest) throws IOException {
        long total = 0;
        int entries = 0;
        try (ZipInputStream zin = new ZipInputStream(new BufferedInputStream(new FileInputStream(zip)))) {
            ZipEntry entry;
            while ((entry = zin.getNextEntry()) != null) {
                entries++;
                if (entries > 5000) throw new IOException("Too many files in bundle");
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
                FileOutputStream fos = new FileOutputStream(outFile);
                try (BufferedOutputStream out = new BufferedOutputStream(fos)) {
                    byte[] buffer = new byte[16384];
                    int read;
                    while ((read = zin.read(buffer)) != -1) {
                        total += read;
                        if (total > MAX_UNZIPPED_BYTES) throw new IOException("Bundle is too large");
                        out.write(buffer, 0, read);
                    }
                    out.flush();
                    fos.getFD().sync();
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
        if (isFdroidInstall()) {
            call.reject("Updates are handled by F-Droid", "DISABLED");
            return;
        }
        String bundleId = call.getString("bundleId", "");
        boolean reload = call.getBoolean("reload", false);
        if (!bundleId.matches(BUNDLE_ID_PATTERN)) {
            call.reject("Invalid bundle id", "INVALID_ARGS");
            return;
        }
        synchronized (bundleLock) {
            if (failedIds().contains(bundleId)) {
                call.reject("Bundle was rolled back earlier", "ROLLED_BACK");
                return;
            }
            File dir = bundleDir(bundleId);
            try {
                if (!isInsideBundlesDir(dir)) {
                    call.reject("Invalid bundle destination", "INVALID_ARGS");
                    return;
                }
            } catch (IOException ex) {
                call.reject("Invalid bundle destination", "INVALID_ARGS");
                return;
            }
            if (!isUsableBundle(dir, bundleId)) {
                call.reject("Bundle is not installed or incompatible", "NOT_STAGED");
                return;
            }
            JSONObject bundleManifest = readBundleManifest(dir);
            int bundleBuild = bundleManifest == null ? -1 : bundleManifest.optInt("buildNumber", -1);
            if (bundleBuild < currentBuildNumber()) {
                call.reject("Bundle is older than the current build", "STALE");
                return;
            }
            SharedPreferences prefs = state();
            String currentPath = prefs.getString("activePath", "");
            String currentId = prefs.getString("activeId", "");
            String pendingId = prefs.getString("pendingId", "");
            boolean currentPending = !pendingId.isEmpty() && pendingId.equals(currentId);
            if (currentPending && !bundleId.equals(currentId)) {
                call.reject("Another update is waiting for a restart", "PENDING_UPDATE");
                return;
            }
            SharedPreferences.Editor editor = prefs.edit();
            if (
                !currentPath.isEmpty() &&
                !currentPath.equals(dir.getAbsolutePath()) &&
                !currentPending &&
                isUsableBundle(new File(currentPath), currentId)
            ) {
                editor.putString("previousId", currentId);
                editor.putString("previousPath", currentPath);
            }
            editor.putString("activeId", bundleId);
            editor.putString("activePath", dir.getAbsolutePath());
            editor.putString("pendingId", bundleId);
            // A reload is already the first boot attempt of the new bundle;
            // a staged-only activation gets its attempt on the next launch.
            editor.putInt("pendingAttempts", reload ? 1 : 0);
            editor.commit();
            setPersistedServerPath(dir.getAbsolutePath());

            if (reload) {
                getBridge().setServerBasePath(dir.getAbsolutePath());
            }
            JSObject result = new JSObject();
            result.put("bundleId", bundleId);
            result.put("reload", reload);
            call.resolve(result);
        }
    }

    @PluginMethod
    public void markHealthy(PluginCall call) {
        synchronized (bundleLock) {
            SharedPreferences prefs = state();
            String activeId = prefs.getString("activeId", "");
            String pendingId = prefs.getString("pendingId", "");
            String servedPath = getBridge() == null ? "" : getBridge().getServerBasePath();
            String activePathPref = prefs.getString("activePath", "");
            boolean servingPending =
                servedPath != null && !servedPath.isEmpty() && servedPath.equals(activePathPref);
            if (!activeId.isEmpty() && activeId.equals(pendingId) && servingPending) {
                prefs.edit().remove("pendingId").putInt("pendingAttempts", 0).commit();
                String activePath = activePathPref;
                try {
                    if (isInsideBundlesDir(new File(activePath))) {
                        setPersistedServerPath(activePath);
                    } else {
                        setPersistedServerPath(null);
                    }
                } catch (IOException ex) {
                    setPersistedServerPath(null);
                }
                pruneBundles(prefs.getString("activeId", ""), prefs.getString("previousId", ""));
            }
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
                if (!stagingInFlight.get()) deleteRecursive(child);
                continue;
            }
            if (!name.equals(activeId) && !name.equals(previousId)) {
                deleteRecursive(child);
            }
        }
    }

    @PluginMethod
    public void reset(PluginCall call) {
        if (isFdroidInstall()) {
            call.reject("Updates are handled by F-Droid", "DISABLED");
            return;
        }
        cancelRequested = true;
        HttpURLConnection active = activeConnection;
        if (active != null) {
            try {
                active.disconnect();
            } catch (Exception ignored) {
                // Best-effort cancel.
            }
        }
        synchronized (bundleLock) {
            stagingInFlight.set(false);
            SharedPreferences prefs = state();
            String activeId = prefs.getString("activeId", "");
            addFailed(activeId);
            SharedPreferences.Editor editor = prefs.edit();
            editor.putInt("epoch", prefs.getInt("epoch", 0) + 1);
            editor.remove("activeId");
            editor.remove("activePath");
            editor.remove("previousId");
            editor.remove("previousPath");
            editor.remove("pendingId");
            editor.putInt("pendingAttempts", 0);
            editor.commit();
            setPersistedServerPath(null);
            pruneBundles("", "");
        }
        call.resolve();
        getBridge().setServerAssetPath("public");
    }

    @PluginMethod
    public void clearFailed(PluginCall call) {
        String id = call.getString("bundleId", "");
        synchronized (bundleLock) {
            List<String> ids = failedIds();
            ids.remove(id);
            state().edit().putString("failedIds", String.join(",", ids)).commit();
        }
        call.resolve();
    }
}
