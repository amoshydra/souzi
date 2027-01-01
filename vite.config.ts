import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { DB_VERSION } from "./src/lib/db-version";
import { OTA_BRIDGE_VERSION, OTA_SCHEMA } from "./src/lib/ota-config";

const pkg = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf8"),
) as { version: string };

// The Android/Capacitor build serves the app from "/".
// The GitHub Pages build sets VITE_BASE_PATH=/souzi/.
const base = process.env.VITE_BASE_PATH || "/";

function gitShortSha(): string {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], {
      stdio: ["ignore", "pipe", "ignore"],
    })
      .toString()
      .trim();
  } catch {
    return "dev";
  }
}

function gitCommitTime(): string {
  try {
    return execFileSync("git", ["show", "-s", "--format=%cI", "HEAD"], {
      stdio: ["ignore", "pipe", "ignore"],
    })
      .toString()
      .trim();
  } catch {
    return new Date().toISOString();
  }
}

export default defineConfig({
  base,
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  plugins: [
    {
      name: "emit-web-bundle",
      generateBundle() {
        // The static Pages build has no native consumer; only root-based
        // Capacitor/OTA builds carry the bundle descriptor.
        if (base !== "/") return;
        const sha = process.env.WEB_GIT_SHA || gitShortSha();
        const info = {
          schema: OTA_SCHEMA,
          bundleId: process.env.WEB_BUNDLE_ID || `dev-${sha}`,
          version: pkg.version,
          gitSha: sha,
          builtAt: process.env.WEB_BUILT_AT || gitCommitTime(),
          buildNumber: Number(process.env.WEB_BUILD_NUMBER || 0),
          minBridge: OTA_BRIDGE_VERSION,
          minNativeVersionCode: Number(process.env.WEB_MIN_NATIVE_VERSION_CODE || 0),
          dbVersion: DB_VERSION,
        };
        this.emitFile({
          type: "asset",
          fileName: "web-bundle.json",
          source: JSON.stringify(info, null, 2),
        });
      },
    },
    react(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: [
        "favicon.svg",
        "apple-touch-icon.png",
        "og-image.png",
        "robots.txt",
        "sitemap.xml",
        "icons/*.png",
      ],
      manifest: {
        name: "Souzi — Chinese Dictionary",
        short_name: "Souzi",
        description:
          "An AI-assisted English–Chinese dictionary for web and Android. Connect your own model. No account, no tracking, and no Souzi server.",
        id: base,
        lang: "en",
        dir: "ltr",
        categories: ["education", "reference"],
        theme_color: "#1f4d40",
        background_color: "#f7f3e8",
        display: "standalone",
        start_url: base,
        scope: base,
        icons: [
          {
            src: `${base}icons/icon-192.png`,
            sizes: "192x192",
            type: "image/png",
          },
          {
            src: `${base}icons/icon-512.png`,
            sizes: "512x512",
            type: "image/png",
          },
          {
            src: `${base}icons/icon-maskable-512.png`,
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,json,svg,png,woff2,gz}"],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        navigateFallback: "index.html",
        cleanupOutdatedCaches: true,
      },
      devOptions: {
        enabled: false,
      },
    }),
  ],
  build: {
    target: "es2022",
    outDir: process.env.VITE_OUT_DIR || "dist",
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return;
          if (
            id.includes("node_modules/react/") ||
            id.includes("node_modules/react-dom/") ||
            id.includes("node_modules/scheduler/")
          ) {
            return "react";
          }
          if (
            id.includes("node_modules/i18next/") ||
            id.includes("node_modules/react-i18next/")
          ) {
            return "i18n";
          }
          if (id.includes("node_modules/lucide-react/")) {
            return "icons";
          }
          return "vendor";
        },
      },
    },
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
  },
});
