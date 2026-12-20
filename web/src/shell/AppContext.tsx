// Shared React context providing locale, ScreenApiClient, navigation, summary
// counts/warnings, and toast feedback across all screens and popups.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { ScreenOutput } from "../../../src/shared/screen-api";
import type { ScreenApiClient } from "../lib/api";
import { detectLocale, t, type Locale } from "../lib/i18n";
import { Toast, type ToastTone } from "../components/Toast";

export type ToastState = {
  message: string;
  tone?: ToastTone;
  actionLabel?: string;
  onAction?: () => void;
};

/** Auto-dismiss timings for transient toast feedback. */
const TOAST_AUTO_DISMISS_MS = 4_500;
const TOAST_ACTION_DISMISS_MS = 7_000;

export type AppContextValue = {
  locale: Locale;
  api: ScreenApiClient;
  navigate: (to: string) => void;
  summary: ScreenOutput<"get_home_summary"> | null;
  summaryError: boolean;
  noticeHidden: boolean;
  setNoticeHidden: (value: boolean) => void;
  refreshSummary: () => Promise<void>;
  showToast: (toast: ToastState) => void;
};

/** Periodic refresh interval for counts and warnings (04_screen_detail.md 2-2). */
export const SUMMARY_POLL_MS = 30_000;

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({
  api,
  navigate,
  locale: initialLocale,
  pollIntervalMs = SUMMARY_POLL_MS,
  children,
}: {
  api: ScreenApiClient;
  navigate: (to: string) => void;
  locale?: Locale;
  pollIntervalMs?: number;
  children: ReactNode;
}) {
  const [browserLocale] = useState<Locale>(detectLocale);
  const [summary, setSummary] =
    useState<ScreenOutput<"get_home_summary"> | null>(null);
  // The language the user chose in settings, once the summary has it. Until
  // then, the browser's.
  const locale = initialLocale ?? summary?.locale ?? browserLocale;
  const noticeKey =
    "1lb:notice:W01:" +
    (document.querySelector<HTMLMetaElement>('meta[name="notice-key"]')
      ?.content ?? "local");
  const [dismissed, setDismissed] = useState(() => {
    try {
      return localStorage.getItem(noticeKey) === "1";
    } catch {
      return false;
    }
  });
  const setNoticeHidden = useCallback(
    (value: boolean) => {
      setDismissed(value);
      try {
        if (value) localStorage.setItem(noticeKey, "1");
        else localStorage.removeItem(noticeKey);
      } catch {
        /* Private browsing may limit storage to this page. */
      }
    },
    [noticeKey],
  );
  const noTarget = summary?.warnings.some((w) => w.id === "W01");
  useEffect(() => {
    if (noTarget === false && dismissed) setNoticeHidden(false);
  }, [noTarget, dismissed, setNoticeHidden]);
  const [summaryError, setSummaryError] = useState(false);
  // The page's language, so the browser picks the right fonts (Chinese,
  // Japanese and Korean share characters drawn differently) and readers.
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  const [toast, setToast] = useState<(ToastState & { id: number }) | null>(
    null,
  );
  const toastSeqRef = useRef(0);

  const refreshSummary = useCallback(async () => {
    setSummaryError(false);
    const outcome = await api.call("get_home_summary", { include_setup: true });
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
    if (pollIntervalMs <= 0) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "hidden") {
        void refreshSummary();
      }
    }, pollIntervalMs);
    return () => window.clearInterval(timer);
  }, [refreshSummary, pollIntervalMs]);

  const showToast = useCallback((next: ToastState) => {
    toastSeqRef.current += 1;
    setToast({ ...next, id: toastSeqRef.current });
  }, []);

  useEffect(() => {
    if (toast === null) return;
    const delay =
      toast.actionLabel !== undefined
        ? TOAST_ACTION_DISMISS_MS
        : TOAST_AUTO_DISMISS_MS;
    const timer = window.setTimeout(() => setToast(null), delay);
    return () => window.clearTimeout(timer);
  }, [toast]);

  return (
    <AppContext.Provider
      value={{
        locale,
        api,
        navigate,
        summary,
        summaryError,
        noticeHidden: dismissed && noTarget === true,
        setNoticeHidden,
        refreshSummary,
        showToast,
      }}
    >
      {children}
      <Toast
        message={toast?.message ?? null}
        {...(toast?.tone !== undefined ? { tone: toast.tone } : {})}
        {...(toast !== null ? { triggerKey: toast.id } : {})}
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
        dismissLabel={t(locale, "common.close")}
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
