import { Component, type ErrorInfo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

function CrashFallback({
  onReload,
  onHome,
}: {
  onReload: () => void;
  onHome: () => void;
}) {
  const { t } = useTranslation();

  return (
    <div className="app">
      <main className="main">
        <div className="shell">
          <section className="app-crash" role="alert">
            <div className="app-crash-mark" aria-hidden="true">
              !
            </div>
            <h1>{t("errors.appCrashTitle")}</h1>
            <p>{t("errors.appCrashBody")}</p>
            <div className="app-crash-actions">
              <button
                type="button"
                className="button button-primary"
                onClick={onReload}
              >
                {t("errors.reloadApp")}
              </button>
              <button
                type="button"
                className="button button-secondary"
                onClick={onHome}
              >
                {t("errors.goToSearch")}
              </button>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}

export class AppErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: unknown): { error: Error } {
    return {
      error: error instanceof Error ? error : new Error(String(error)),
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("App render failed", error, info.componentStack);
  }

  private reload = (): void => {
    window.location.reload();
  };

  private goHome = (): void => {
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${window.location.search}#/`,
    );
    window.location.reload();
  };

  render(): ReactNode {
    if (this.state.error) {
      return <CrashFallback onReload={this.reload} onHome={this.goHome} />;
    }
    return this.props.children;
  }
}
