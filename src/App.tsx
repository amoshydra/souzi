import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { App as CapacitorApp } from "@capacitor/app";
import { Search, Settings, Star } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Theme } from "./types";
import { useKeyboardViewport } from "./hooks/useKeyboardViewport";
import { SearchPage } from "./components/SearchPage";
import { applyUiScale } from "./lib/ui-scale";
import {
  listAiFavorites,
  migrateLegacyFavorites,
  removeAiFavorite,
  type AiSavedTerm,
} from "./lib/db";
import { InstallView } from "./components/InstallView";
import { Logo } from "./components/Logo";
import { RouteFallback } from "./components/RouteFallback";
import { Toast, type ToastMessage } from "./components/Toast";
import {
  backNavigation,
  createInitialNavigation,
  navigateTo,
  parseHash,
  routeKey,
  routeToHash,
  syncNavigationState,
  type NavigationState,
  type Route,
  type Tab,
} from "./lib/navigation";
import {
  autoCheckForWebUpdate,
  markWebBundleHealthy,
} from "./lib/web-update";

const LookupView = lazy(() =>
  import("./components/LookupView").then((module) => ({
    default: module.LookupView,
  })),
);
const SavedView = lazy(() =>
  import("./components/SavedView").then((module) => ({
    default: module.SavedView,
  })),
);
const SettingsView = lazy(() =>
  import("./components/SettingsView").then((module) => ({
    default: module.SettingsView,
  })),
);
const AboutView = lazy(() =>
  import("./components/AboutView").then((module) => ({
    default: module.AboutView,
  })),
);

function preloadSavedView(): void {
  void import("./components/SavedView").catch(() => {});
}

function preloadSettingsView(): void {
  void import("./components/SettingsView").catch(() => {});
}

function getInitialTheme(): Theme {
  const stored = localStorage.getItem("souzi-theme");
  if (stored === "light" || stored === "dark" || stored === "system") {
    return stored;
  }
  return "system";
}

export default function App() {
  useKeyboardViewport();
  const { t } = useTranslation();
  const mainRef = useRef<HTMLElement>(null);
  const initialRouteRef = useRef(true);
  const [route, setRoute] = useState<Route>(parseHash);
  useEffect(() => {
    applyUiScale();
  }, []);
  const navRef = useRef<NavigationState>(createInitialNavigation(route));
  const [activeTab, setActiveTab] = useState<Tab>(navRef.current.activeTab);
  const [ready, setReady] = useState(false);
  const [bootOk, setBootOk] = useState(false);
  const [aiFavorites, setAiFavorites] = useState<AiSavedTerm[]>([]);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [theme, setTheme] = useState<Theme>(getInitialTheme);

  const showToast = useCallback(
    (message: string, tone: "default" | "error" = "default") => {
      setToast({ message, tone });
    },
    [],
  );

  const navigate = useCallback(
    (next: Route, options?: { replace?: boolean }) => {
      const hash = routeToHash(next);
      const currentHash = window.location.hash;
      const nextState = navigateTo(navRef.current, next, options);

      navRef.current = nextState;
      setActiveTab(nextState.activeTab);
      setRoute(next);

      if (options?.replace) {
        window.history.replaceState(null, "", hash);
      } else if (hash !== currentHash) {
        window.history.pushState(null, "", hash);
      }
    },
    [],
  );

  const goBack = useCallback((): boolean => {
    const result = backNavigation(navRef.current);
    if (result.exit) return false;

    navRef.current = result.state;
    setActiveTab(result.state.activeTab);
    setRoute(result.route);

    const hash = routeToHash(result.route);
    if (window.location.hash !== hash) {
      window.history.replaceState(null, "", hash);
    }
    return true;
  }, []);

  const handleBack = useCallback(() => {
    goBack();
  }, [goBack]);

  const refreshAiFavorites = useCallback(async () => {
    setAiFavorites(await listAiFavorites());
  }, []);

  useEffect(() => {
    if (ready) return;
    document.title = t("meta.title");
  }, [ready, t]);

  useEffect(() => {
    const handlePopState = () => {
      const next = parseHash();
      const nextState = syncNavigationState(navRef.current, next);
      navRef.current = nextState;
      setActiveTab(nextState.activeTab);
      setRoute(next);
    };

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  useEffect(() => {
    let active = true;

    async function init() {
      try {
        await migrateLegacyFavorites();
        const favorites = await listAiFavorites();
        if (!active) return;
        setAiFavorites(favorites);
      } catch (error) {
        console.error("App initialization failed", error);
      }
      if (!active) return;
      setBootOk(true);
      setReady(true);
      navigator.storage?.persist?.().catch(() => {
        // Persistence is best-effort.
      });
    }

    void init();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!ready || !bootOk) return;
    // Consider the bundle healthy only after initialization succeeded and the
    // shell has stayed error-free for a short window. A failed or hanging
    // init leaves the pending bundle eligible for rollback. Auto-check runs
    // only after the healthy mark settled.
    let hadError = false;
    let errorWindows = 0;
    let cancelled = false;
    let healthTimer: number | undefined;
    let autoTimer: number | undefined;
    const fail = () => {
      hadError = true;
    };
    window.addEventListener("error", fail);
    window.addEventListener("unhandledrejection", fail);
    const armHealthCheck = () => {
      healthTimer = window.setTimeout(() => {
        if (cancelled) return;
        if (hadError) {
          hadError = false;
          errorWindows += 1;
          if (errorWindows >= 3) {
            console.warn(
              "Web bundle health check skipped after repeated runtime errors",
            );
            return;
          }
          armHealthCheck();
          return;
        }
        void markWebBundleHealthy().then((healthy) => {
          if (cancelled || !healthy) return;
          autoTimer = window.setTimeout(() => {
            void autoCheckForWebUpdate();
          }, 2500);
        });
      }, 2000);
    };
    armHealthCheck();
    return () => {
      cancelled = true;
      if (healthTimer !== undefined) window.clearTimeout(healthTimer);
      if (autoTimer !== undefined) window.clearTimeout(autoTimer);
      window.removeEventListener("error", fail);
      window.removeEventListener("unhandledrejection", fail);
    };
  }, [ready, bootOk]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    let disposed = false;
    let listener: { remove: () => Promise<void> } | undefined;

    void CapacitorApp.addListener("backButton", () => {
      const active = document.activeElement;
      const typing =
        active instanceof HTMLElement &&
        active.matches(
          "input, textarea, select, [contenteditable='true'], [contenteditable='']",
        );
      if (typing || document.documentElement.classList.contains("keyboard-open")) {
        if (active instanceof HTMLElement) active.blur();
        return;
      }

      if (!ready) return;
      if (!goBack()) void CapacitorApp.exitApp();
    }).then((handle) => {
      if (disposed) {
        void handle.remove();
        return;
      }
      listener = handle;
    });

    return () => {
      disposed = true;
      void listener?.remove();
    };
  }, [goBack, ready]);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const resolved =
        theme === "system" ? (media.matches ? "dark" : "light") : theme;
      document.documentElement.dataset.theme = resolved;
      document.documentElement.style.colorScheme = resolved;
    };

    apply();
    localStorage.setItem("souzi-theme", theme);

    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [theme]);

  useEffect(() => {
    if (initialRouteRef.current) {
      initialRouteRef.current = false;
      return;
    }

    window.scrollTo({ top: 0, behavior: "auto" });

    let frame = 0;
    let attempts = 0;
    const key = routeKey(route);
    const focusHeading = () => {
      const heading = mainRef.current?.querySelector<HTMLElement>(
        `[data-route="${key}"] h1`,
      );
      if (heading) {
        if (!heading.hasAttribute("tabindex")) {
          heading.setAttribute("tabindex", "-1");
        }
        heading.focus({ preventScroll: true });
        return;
      }
      attempts += 1;
      if (attempts < 60) {
        frame = window.requestAnimationFrame(focusHeading);
        return;
      }
      mainRef.current?.focus({ preventScroll: true });
    };

    frame = window.requestAnimationFrame(focusHeading);

    return () => window.cancelAnimationFrame(frame);
  }, [route]);

  const savedCount = aiFavorites.length;
  const isNavActive = (name: Tab) => activeTab === name;

  if (!ready) {
    return (
      <div className="app setup-app">
        <main className="main">
          <div className="shell">
            <div className="loading-screen" role="status" aria-live="polite">
              <Logo size={54} decorative />
              <div className="loading-title">{t("app.loadingTitle")}</div>
              <div className="loading-sub">{t("app.loadingSub")}</div>
              <div className="loading-bar">
                <div className="loading-bar-fill" />
              </div>
            </div>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="app">
      <a
        className="skip-link"
        href="#main-content"
        onClick={(event) => {
          event.preventDefault();
          mainRef.current?.focus();
        }}
      >
        {t("a11y.skipToContent")}
      </a>
      <header className="header">
        <div className="shell header-inner">
          <button
            type="button"
            className="brand"
            onClick={() => navigate({ name: "search" })}
          >
            <Logo size={36} decorative />
            <span className="brand-text">
              <span className="brand-name">{t("app.name")}</span>
              <span className="brand-sub" lang="zh">
                {t("app.brandHan")}
              </span>
            </span>
            <span className="sr-only">{t("nav.home")}</span>
          </button>

          <nav className="header-nav" aria-label={t("a11y.primaryNav")}>
            <button
              type="button"
              className={`nav-link ${isNavActive("search") ? "nav-link-active" : ""}`}
              onClick={() => navigate({ name: "search" })}
              aria-current={isNavActive("search") ? "page" : undefined}
            >
              <Search size={16} aria-hidden="true" />
              {t("nav.search")}
            </button>
            <button
              type="button"
              className={`nav-link ${isNavActive("saved") ? "nav-link-active" : ""}`}
              onClick={() => navigate({ name: "saved" })}
              onPointerEnter={preloadSavedView}
              onFocus={preloadSavedView}
              aria-current={isNavActive("saved") ? "page" : undefined}
            >
              <Star size={16} aria-hidden="true" />
              {t("nav.saved")}
              {savedCount > 0 && <span className="nav-count">{savedCount}</span>}
            </button>
            <button
              type="button"
              className={`nav-link ${isNavActive("settings") ? "nav-link-active" : ""}`}
              onClick={() => navigate({ name: "settings" })}
              onPointerEnter={preloadSettingsView}
              onFocus={preloadSettingsView}
              aria-current={isNavActive("settings") ? "page" : undefined}
            >
              <Settings size={16} aria-hidden="true" />
              {t("nav.settings")}
            </button>
          </nav>
        </div>
      </header>

      <main className="main" id="main-content" ref={mainRef} tabIndex={-1}>
        <div className="shell">
          <div
            className="route-content"
            key={routeKey(route)}
            data-route={routeKey(route)}
          >
            <Suspense fallback={<RouteFallback />}>
              {route.name === "search" ? (
                <SearchPage
                  onOpenLookup={(term) => navigate({ name: "lookup", term })}
                  onAbout={() => navigate({ name: "about" })}
                  onOpenSettings={() => navigate({ name: "settings" })}
                  onToast={showToast}
                />
              ) : route.name === "lookup" ? (
                <LookupView
                  term={route.term}
                  onBack={handleBack}
                  onOpenLookup={(term) => navigate({ name: "lookup", term })}
                  onOpenSettings={() => navigate({ name: "settings" })}
                  onSavedChange={() => void refreshAiFavorites()}
                  onToast={showToast}
                />
              ) : route.name === "saved" ? (
                <SavedView
                  favorites={aiFavorites}
                  onOpen={(term) => navigate({ name: "lookup", term })}
                  onRemove={async (term) => {
                    await removeAiFavorite(term);
                    await refreshAiFavorites();
                    showToast(t("toast.removedSaved"));
                  }}
                  onBrowse={() => navigate({ name: "search" })}
                />
              ) : route.name === "settings" ? (
                <SettingsView
                  theme={theme}
                  onThemeChange={setTheme}
                  onAbout={() => navigate({ name: "about" })}
                />
              ) : route.name === "install" ? (
                <InstallView onBack={handleBack} />
              ) : (
                <AboutView
                  onBack={handleBack}
                  onOpenSettings={() => navigate({ name: "settings" })}
                  onOpenInstall={() => navigate({ name: "install" })}
                />
              )}
            </Suspense>
          </div>
        </div>
      </main>

      <nav className="bottom-nav" aria-label={t("a11y.mobileNav")}>
        <button
          type="button"
          className={`bottom-link ${isNavActive("search") ? "bottom-link-active" : ""}`}
          onClick={() => navigate({ name: "search" })}
          aria-current={isNavActive("search") ? "page" : undefined}
        >
          <Search size={21} aria-hidden="true" />
          <span>{t("nav.search")}</span>
        </button>
        <button
          type="button"
          className={`bottom-link ${isNavActive("saved") ? "bottom-link-active" : ""}`}
          onClick={() => navigate({ name: "saved" })}
          onPointerEnter={preloadSavedView}
          onFocus={preloadSavedView}
          aria-current={isNavActive("saved") ? "page" : undefined}
        >
          <Star size={21} aria-hidden="true" />
          <span>{t("nav.saved")}</span>
          {savedCount > 0 && <span className="bottom-dot" aria-hidden="true" />}
        </button>
        <button
          type="button"
          className={`bottom-link ${isNavActive("settings") ? "bottom-link-active" : ""}`}
          onClick={() => navigate({ name: "settings" })}
          onPointerEnter={preloadSettingsView}
          onFocus={preloadSettingsView}
          aria-current={isNavActive("settings") ? "page" : undefined}
        >
          <Settings size={21} aria-hidden="true" />
          <span>{t("nav.settings")}</span>
        </button>
      </nav>

      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}
