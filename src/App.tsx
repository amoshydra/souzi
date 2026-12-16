import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { App as CapacitorApp } from "@capacitor/app";
import { Search, Settings, Star } from "lucide-react";
import { useTranslation } from "react-i18next";
import type {
  DictionaryMeta,
  EnglishCoreMeta,
  EnglishCoreStatus,
  EnglishSavedWord,
  EnglishSearchIndex,
  SearchIndex,
  Theme,
  UserWord,
} from "./types";
import {
  getDictionaryMeta,
  getEnglishEntryByWord,
  getEntryBySimp,
  listEnglishFavorites,
  listFavorites,
  loadEnglishCore,
  loadSearchIndex,
  removeEnglishFavorite,
  removeFavorite,
} from "./lib/db";
import {
  ECDICT_CORE_VERSION,
  ensureEnglishCore,
} from "./lib/english-core";
import type { FullEnglishMeta } from "./types";
import { useKeyboardViewport } from "./hooks/useKeyboardViewport";
import { useNativeCedictDownload } from "./hooks/useNativeCedictDownload";
import { useFullEnglishDownload } from "./hooks/useFullEnglishDownload";
import { useExamplePack } from "./hooks/useExamplePack";
import { useRelatedPack } from "./hooks/useRelatedPack";
import { usePackPolicy } from "./hooks/usePackPolicy";
import { getFullEnglishStatus, removeFullEnglishPack, searchFullEnglish } from "./lib/full-english";
import { ChineseDownloadBanner } from "./components/ChineseDownloadBanner";
import { PendingPacksCard } from "./components/PendingPacksCard";
import { SearchPage } from "./components/SearchPage";
import { applyUiScale } from "./lib/ui-scale";
import { loadAiProvider } from "./lib/ai-provider";
import {
  listAiFavorites,
  removeAiFavorite,
  type AiSavedTerm,
} from "./lib/db";
import { lemmaCandidates } from "./lib/lemma";
import { InstallView } from "./components/InstallView";
import { SetupView } from "./components/SetupView";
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

const EntryView = lazy(() =>
  import("./components/EntryView").then((module) => ({
    default: module.EntryView,
  })),
);
const LookupView = lazy(() =>
  import("./components/LookupView").then((module) => ({
    default: module.LookupView,
  })),
);
const EnglishEntryView = lazy(() =>
  import("./components/EnglishEntryView").then((module) => ({
    default: module.EnglishEntryView,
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
const DownloadsView = lazy(() =>
  import("./components/DownloadsView").then((module) => ({
    default: module.DownloadsView,
  })),
);
const ImportView = lazy(() =>
  import("./components/ImportView").then((module) => ({
    default: module.ImportView,
  })),
);
const AboutView = lazy(() =>
  import("./components/AboutView").then((module) => ({
    default: module.AboutView,
  })),
);

// Warm the two most-used lazy tabs on hover/focus. Errors are ignored; the
// real route render will surface any loading problem through Suspense.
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

type SetupChoice = "download" | "skip";
const SETUP_CHOICE_KEY = "souzi-setup-choice";

function getSetupChoice(): SetupChoice | null {
  try {
    const stored = localStorage.getItem(SETUP_CHOICE_KEY);
    return stored === "download" || stored === "skip" ? stored : null;
  } catch {
    return null;
  }
}

function saveSetupChoice(choice: SetupChoice): void {
  try {
    localStorage.setItem(SETUP_CHOICE_KEY, choice);
  } catch {
    // The current session can still continue if storage is unavailable.
  }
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
  const [meta, setMeta] = useState<DictionaryMeta | null>(null);
  const [index, setIndex] = useState<SearchIndex | null>(null);
  const [favorites, setFavorites] = useState<UserWord[]>([]);
  const [englishIndex, setEnglishIndex] = useState<EnglishSearchIndex | null>(
    null,
  );
  const [englishStatus, setEnglishStatus] =
    useState<EnglishCoreStatus>("idle");
  const [englishMeta, setEnglishMeta] = useState<EnglishCoreMeta | null>(null);
  const [englishFavorites, setEnglishFavorites] = useState<EnglishSavedWord[]>(
    [],
  );
  const [aiFavorites, setAiFavorites] = useState<AiSavedTerm[]>([]);
  const [fullEnglishMeta, setFullEnglishMeta] =
    useState<FullEnglishMeta | null>(null);
  const [setupMode, setSetupMode] = useState(false);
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

  const refreshFavorites = useCallback(async () => {
    setFavorites(await listFavorites());
  }, []);

  const refreshEnglishFavorites = useCallback(async () => {
    setEnglishFavorites(await listEnglishFavorites());
  }, []);

  const refreshAiFavorites = useCallback(async () => {
    setAiFavorites(await listAiFavorites());
  }, []);

  const reloadDictionary = useCallback(async () => {
    const [nextMeta, nextIndex, nextFavorites] = await Promise.all([
      getDictionaryMeta(),
      loadSearchIndex(),
      listFavorites(),
    ]);
    setMeta(nextMeta ?? null);
    setIndex(nextIndex);
    setFavorites(nextFavorites);
  }, []);

  const handleChineseInstalled = useCallback(async () => {
    await reloadDictionary();
    showToast(t("toast.chineseReady"));
  }, [reloadDictionary, showToast, t]);

  const nativeDownload = useNativeCedictDownload({
    onInstalled: handleChineseInstalled,
  });

  const handleFullEnglishInstalled = useCallback(
    async (installedMeta: FullEnglishMeta) => {
      setFullEnglishMeta(installedMeta);
      showToast(t("toast.fullEnglishReady"));
    },
    [showToast, t],
  );

  const fullEnglishDownload = useFullEnglishDownload({
    onInstalled: handleFullEnglishInstalled,
  });

  const packPolicy = usePackPolicy();
  const examplePack = useExamplePack({
    refreshManifest: packPolicy.allowedNow,
  });
  const relatedPack = useRelatedPack({
    refreshManifest: packPolicy.allowedNow,
  });
  const [packPromptDismissed, setPackPromptDismissed] = useState(false);
  const autoStartingRef = useRef(new Set<string>());

  // A pack may have been installed through another path (for example an old
  // session). Once it is ready, a saved reminder is no longer useful.
  useEffect(() => {
    if (examplePack.meta) packPolicy.dismiss("examples");
    if (relatedPack.meta) packPolicy.dismiss("related");
    // Only a change in installed state matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [examplePack.meta, relatedPack.meta]);

  const autoAllowed = packPolicy.autoAllowed;
  const pendingPacks = packPolicy.pending;
  const requestPackInstall = packPolicy.requestInstall;

  // Automatic resume is opt-in and only runs with an explicit Wi-Fi/Ethernet
  // type. Saved packs stay put on metered or uncertain connections.
  useEffect(() => {
    if (!autoAllowed || pendingPacks.length === 0) return;
    for (const entry of pendingPacks) {
      if (autoStartingRef.current.has(entry.id)) continue;
      const state = entry.id === "examples" ? examplePack : relatedPack;
      if (state.meta || state.phase !== "idle") continue;
      autoStartingRef.current.add(entry.id);
      void requestPackInstall(entry.id, state.install).finally(() =>
        autoStartingRef.current.delete(entry.id),
      );
    }
  }, [
    autoAllowed,
    pendingPacks,
    requestPackInstall,
    examplePack.meta,
    examplePack.phase,
    examplePack.install,
    relatedPack.meta,
    relatedPack.phase,
    relatedPack.install,
  ]);

  const removeFullEnglish = useCallback(async () => {
    try {
      await removeFullEnglishPack();
      setFullEnglishMeta(null);
      showToast(t("toast.fullEnglishRemoved"));
    } catch {
      showToast(t("toast.fullEnglishRemoveError"), "error");
    }
  }, [showToast, t]);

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
      const [
        currentMeta,
        currentIndex,
        currentEnglish,
        currentFavorites,
        currentEnglishFavorites,
        currentAiFavorites,
        currentFullEnglish,
      ] = await Promise.all([
        getDictionaryMeta(),
        loadSearchIndex(),
        loadEnglishCore(),
        listFavorites(),
        listEnglishFavorites(),
        listAiFavorites(),
        getFullEnglishStatus(),
      ]);
      if (!active) return;
      setFullEnglishMeta(currentFullEnglish);
      setAiFavorites(currentAiFavorites);

      const setupChoice = getSetupChoice();
      const chineseIsReady =
        currentMeta?.kind === "cedict" && currentIndex !== null;
      let nextEnglish = currentEnglish;
      let englishFailed = false;

      // The English core ships with the app. Install or update it silently
      // instead of asking the user to perform a setup step for included data.
      if (nextEnglish?.meta.version !== ECDICT_CORE_VERSION) {
        try {
          const installed = await ensureEnglishCore();
          if (!active) return;
          nextEnglish = installed;
        } catch {
          if (!active) return;
          // Core dictionary data ships in the APK, not the web bundle; a
          // failure here is surfaced in the UI but is not an OTA boot failure.
          englishFailed = true;
        }
      }

      const englishIsCurrent =
        nextEnglish?.meta.version === ECDICT_CORE_VERSION;

      setMeta(currentMeta ?? null);
      setIndex(currentIndex);
      setFavorites(currentFavorites);
      setEnglishFavorites(currentEnglishFavorites);
      setEnglishIndex(
        englishIsCurrent && nextEnglish ? nextEnglish.index : null,
      );
      setEnglishMeta(nextEnglish?.meta ?? null);
      setEnglishStatus(
        englishIsCurrent ? "ready" : englishFailed ? "error" : "idle",
      );
      setSetupMode(setupChoice === null && !chineseIsReady);
      setBootOk(true);
      setReady(true);

      navigator.storage?.persist?.().catch(() => {
        // Persistence is best-effort.
      });
    }

    void init().catch((error) => {
      console.error("App initialization failed", error);
      if (active) {
        setSetupMode(true);
        setReady(true);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!ready || !bootOk) return;
    // Consider the bundle healthy only after initialization succeeded and the
    // shell has stayed error-free for a short window. A failed or hanging
    // init leaves the pending bundle eligible for rollback. Auto-check runs
    // only after the healthy mark settled so it cannot see a stale pending
    // bundle and arm the check throttle.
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
          // A transient error restarts the quiet window; persistent errors
          // stop after three windows so this timer cannot run forever.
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

      if (!ready || setupMode) return;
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
  }, [goBack, ready, setupMode]);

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

    // Move focus to the page heading so screen reader and keyboard users know
    // the route changed. Lazy routes briefly render a fallback, so wait a few
    // frames for the real heading to appear.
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

  const openSimp = async (simp: string) => {
    const entry = await getEntryBySimp(simp);
    if (!entry) {
      showToast(t("toast.wordGone"), "error");
      return;
    }
    navigate({ name: "entry", kind: "zh", id: entry.id });
  };

  const openEnglish = (id: number) => {
    navigate({ name: "entry", kind: "en", id });
  };

  const resolveLookupTerm = useCallback(
    (term: string): string => {
      if (!englishIndex) return term;
      const normalized = term.trim().toLowerCase();
      for (const candidate of lemmaCandidates(normalized)) {
        if (englishIndex.words[candidate]?.length) return candidate;
      }
      return term.trim();
    },
    [englishIndex],
  );

  const openEnglishWord = async (word: string) => {
    try {
      if (fullEnglishMeta) {
        const matches = await searchFullEnglish(word);
        const exact =
          matches.find((match) => match.match === "word") ?? matches[0];
        if (exact) {
          openEnglish(exact.id);
          return;
        }
      } else {
        const entry = await getEnglishEntryByWord(word);
        if (entry) {
          openEnglish(entry.id);
          return;
        }
      }
      showToast(t("toast.wordNotFound"), "error");
    } catch {
      showToast(t("toast.wordOpenError"), "error");
    }
  };

  const installEnglish = async () => {
    setEnglishStatus("loading");
    try {
      const { index: nextIndex, meta: nextMeta } = await ensureEnglishCore();
      setEnglishIndex(nextIndex);
      setEnglishMeta(nextMeta);
      setEnglishStatus("ready");
    } catch {
      setEnglishStatus("error");
    }
  };

  const handleChineseImported = async () => {
    await reloadDictionary();
  };

  const finishSetup = useCallback(
    (choice: SetupChoice) => {
      saveSetupChoice(choice);
      setSetupMode(false);
      navigate({ name: "search" }, { replace: true });
    },
    [navigate],
  );

  const handleSkipSetup = useCallback(() => {
    finishSetup("skip");
  }, [finishSetup]);

  const handleFinishChineseSetup = useCallback(() => {
    finishSetup("download");
  }, [finishSetup]);

  const handleSetupOpenPacks = useCallback(() => {
    saveSetupChoice("skip");
    setSetupMode(false);
    navigate({ name: "downloads" });
  }, [navigate]);

  const installPendingPacks = useCallback(() => {
    for (const entry of packPolicy.pending) {
      const state = entry.id === "examples" ? examplePack : relatedPack;
      if (state.meta) continue;
      void packPolicy.requestInstall(entry.id, state.install);
    }
  }, [packPolicy, examplePack, relatedPack]);

  const savedCount = favorites.length + englishFavorites.length + aiFavorites.length;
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

  if (setupMode) {
    return (
      <div className="app setup-app">
        <SetupView
          chineseMeta={meta}
          englishStatus={englishStatus}
          onInstallEnglish={installEnglish}
          onChineseImported={handleChineseImported}
          onSkip={handleSkipSetup}
          onNext={handleFinishChineseSetup}
          download={nativeDownload}
          fullEnglishMeta={fullEnglishMeta}
          fullDownload={fullEnglishDownload}
          examplePack={examplePack}
          relatedPack={relatedPack}
          packPolicy={packPolicy}
          onOpenDownloads={handleSetupOpenPacks}
        />
        <Toast toast={toast} onDismiss={() => setToast(null)} />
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
        {route.name !== "downloads" && (
          <ChineseDownloadBanner
            download={nativeDownload}
            onOpenDownloads={() => navigate({ name: "downloads" })}
          />
        )}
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
              index={index}
              englishIndex={englishIndex}
              englishStatus={englishStatus}
              fullEnglish={fullEnglishMeta !== null}
              onOpenEntry={(id) =>
                navigate({ name: "entry", kind: "zh", id })
              }
              onOpenEnglish={openEnglish}
              onOpenSimp={openSimp}
              onAbout={() => navigate({ name: "about" })}
              onOpenSettings={() => navigate({ name: "settings" })}
              onOpenLookup={(term) =>
                navigate({ name: "lookup", term: resolveLookupTerm(term) })
              }
              onToast={showToast}
              homePrompt={
                !packPromptDismissed && packPolicy.pending.length > 0 ? (
                  <PendingPacksCard
                    pending={packPolicy.pending}
                    network={packPolicy.network}
                    reason={packPolicy.reasonNow}
                    onInstall={installPendingPacks}
                    onOpenPacks={() => navigate({ name: "downloads" })}
                    onDismiss={() => setPackPromptDismissed(true)}
                  />
                ) : undefined
              }
            />
          ) : route.name === "lookup" ? (
            <LookupView
              term={route.term}
              onBack={handleBack}
              onOpenLookup={(term) =>
                navigate({ name: "lookup", term: resolveLookupTerm(term) })
              }
              onOpenSettings={() => navigate({ name: "settings" })}
              onSearchOffline={(term) => {
                try {
                  sessionStorage.setItem("souzi-query", term);
                } catch {
                  // storage unavailable
                }
                navigate({ name: "search" });
              }}
              onSavedChange={() => {
                void refreshFavorites();
                void refreshEnglishFavorites();
                void refreshAiFavorites();
              }}
              onOpenLocal={(kind, id) =>
                navigate({ name: "entry", kind, id })
              }
              lexiconReady={Boolean(englishIndex || index)}
              isKnownWord={
                englishIndex && !fullEnglishMeta
                  ? (word) =>
                      Boolean(
                        englishIndex.words[word]?.length ||
                          englishIndex.variants[word]?.length,
                      )
                  : undefined
              }
              onToast={showToast}
            />
          ) : route.name === "entry" ? (
            route.kind === "zh" ? (
              <EntryView
                id={route.id}
                favorites={favorites}
                onBack={handleBack}
                onOpenEntry={(id) =>
                  navigate({ name: "entry", kind: "zh", id })
                }
                onOpenSimp={openSimp}
                onFavoriteChange={() => void refreshFavorites()}
                onToast={showToast}
              />
            ) : (
              <EnglishEntryView
                id={route.id}
                favorites={englishFavorites}
                fullEnglish={fullEnglishMeta !== null}
                chineseReady={Boolean(index)}
                onBack={handleBack}
                onOpenWord={openEnglishWord}
                onOpenSimp={openSimp}
                onFavoriteChange={() => void refreshEnglishFavorites()}
                onToast={showToast}
              />
            )
          ) : route.name === "saved" ? (
            <SavedView
              favorites={favorites}
              englishFavorites={englishFavorites}
              lookupFavorites={aiFavorites}
              onOpenLookup={(term) => navigate({ name: "lookup", term })}
              onRemoveLookup={async (term) => {
                await removeAiFavorite(term);
                await refreshAiFavorites();
                showToast(t("toast.removedSaved"));
              }}
              onOpenSimp={(simp) => {
                if (loadAiProvider()) {
                  navigate({ name: "lookup", term: simp });
                } else {
                  void openSimp(simp);
                }
              }}
              onOpenEnglish={(id, word) => {
                if (loadAiProvider()) {
                  navigate({ name: "lookup", term: word });
                } else {
                  openEnglish(id);
                }
              }}
              onRemove={async (simp) => {
                await removeFavorite(simp);
                await refreshFavorites();
                showToast(t("toast.removedSaved"));
              }}
              onRemoveEnglish={async (key) => {
                await removeEnglishFavorite(key);
                await refreshEnglishFavorites();
                showToast(t("toast.removedSaved"));
              }}
              onBrowse={() => navigate({ name: "search" })}
            />
          ) : route.name === "settings" ? (
            <SettingsView
              theme={theme}
              onThemeChange={setTheme}
              onDownloads={() => navigate({ name: "downloads" })}
              onAbout={() => navigate({ name: "about" })}
              pendingPacks={packPolicy.pending.length}
            />
          ) : route.name === "downloads" ? (
            <DownloadsView
              chineseMeta={meta}
              englishStatus={englishStatus}
              download={nativeDownload}
              fullEnglishMeta={fullEnglishMeta}
              fullDownload={fullEnglishDownload}
              examplePack={examplePack}
              relatedPack={relatedPack}
              packPolicy={packPolicy}
              onRemoveFullEnglish={() => void removeFullEnglish()}
              onBack={handleBack}
              onInstallEnglish={installEnglish}
              onImport={() => navigate({ name: "import" })}
              onOpenInstall={() => navigate({ name: "install" })}
            />
          ) : route.name === "install" ? (
            <InstallView onBack={handleBack} />
          ) : route.name === "about" ? (
            <AboutView
              onBack={handleBack}
              onOpenSettings={() => navigate({ name: "settings" })}
            />
          ) : (
            <ImportView
              meta={meta}
              onImported={() => void reloadDictionary()}
              onDone={() => navigate({ name: "search" }, { replace: true })}
              onBack={handleBack}
              onToast={showToast}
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
