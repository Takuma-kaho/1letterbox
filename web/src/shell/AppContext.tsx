// Shared React context providing locale, ScreenApiClient, navigation, summary
// counts/warnings, and toast feedback across all screens and popups.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import type { ScreenOutput } from "../../../src/shared/screen-api";
import type { ScreenApiClient } from "../lib/api";
import { detectLocale, type Locale } from "../lib/i18n";
import { Toast } from "../components/Toast";

export type ToastState = {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
};

export type AppContextValue = {
  locale: Locale;
  api: ScreenApiClient;
  navigate: (to: string) => void;
  summary: ScreenOutput<"get_home_summary"> | null;
  summaryError: boolean;
  refreshSummary: () => Promise<void>;
  showToast: (toast: ToastState) => void;
};

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({
  api,
  navigate,
  locale: initialLocale,
  children,
}: {
  api: ScreenApiClient;
  navigate: (to: string) => void;
  locale?: Locale;
  children: ReactNode;
}) {
  const [locale] = useState<Locale>(() => initialLocale ?? detectLocale());
  const [summary, setSummary] =
    useState<ScreenOutput<"get_home_summary"> | null>(null);
  const [summaryError, setSummaryError] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);

  const refreshSummary = useCallback(async () => {
    setSummaryError(false);
    const outcome = await api.call("get_home_summary", {});
    if (
      outcome.kind === "result" &&
      outcome.result.status === "ok" &&
      outcome.result.data !== undefined
    ) {
      setSummary(outcome.result.data);
    } else if (outcome.kind === "network_error") {
      setSummaryError(true);
    }
  }, [api]);

  useEffect(() => {
    void refreshSummary();
  }, [refreshSummary]);

  const showToast = useCallback((next: ToastState) => setToast(next), []);

  return (
    <AppContext.Provider
      value={{
        locale,
        api,
        navigate,
        summary,
        summaryError,
        refreshSummary,
        showToast,
      }}
    >
      {children}
      <Toast
        message={toast?.message ?? null}
        {...(toast?.actionLabel !== undefined
          ? { actionLabel: toast.actionLabel }
          : {})}
        {...(toast?.onAction !== undefined
          ? {
              onAction: () => {
                toast.onAction?.();
                setToast(null);
              },
            }
          : {})}
        onDismiss={() => setToast(null)}
      />
    </AppContext.Provider>
  );
}

export function useApp(): AppContextValue {
  const value = useContext(AppContext);
  if (value === null) throw new Error("useApp must be used inside AppProvider");
  return value;
}
