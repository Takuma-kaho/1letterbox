// Root component of the 1LetterBox screen application.
// Connects to the real /api/ops/* screen API by default (redirecting to /login
// on HTTP 401). In local Vite dev mode only, appending ?mock=1 loads the
// in-memory stage 5 mock so screens can be previewed without GitHub OAuth;
// Vite tree-shakes both the dev catalog and mock client out of production builds.
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { createHttpScreenApiClient, type ScreenApiClient } from "./lib/api";
import { useRouter, type AppRoute } from "./lib/router";
import { AgentDetailPopup } from "./popups/AgentDetailPopup";
import { ApprovalPopup } from "./popups/ApprovalPopup";
import { GettingStarted, HelpCenter } from "./popups/Onboarding";
import { RegisterAgentPopup } from "./popups/RegisterAgentPopup";
import { SearchPopup } from "./popups/SearchPopup";
import { SettingsPopup } from "./popups/SettingsPopup";
import { HomeScreen } from "./screens/HomeScreen";
import { MailScreen } from "./screens/MailScreen";
import { hosted } from "./hosted/client";
import { Subscription } from "./hosted/Subscription";
import { AppProvider, useApp } from "./shell/AppContext";
import { AppShell } from "./shell/AppShell";

const DevComponentCatalog = import.meta.env.DEV
  ? lazy(() =>
      import("./dev/ComponentCatalog").then((mod) => ({
        default: mod.ComponentCatalog,
      })),
    )
  : null;

const DevMockApp = import.meta.env.DEV
  ? lazy(() =>
      import("./lib/mock-api").then((mod) => ({
        default: function MockAppBridge() {
          const mockApi = useMemo(() => mod.createMockScreenApiClient(), []);
          return <App api={mockApi} />;
        },
      })),
    )
  : null;

function redirectToLogin(): void {
  const returnPath = `${window.location.pathname}${window.location.search}`;
  const target =
    returnPath === "/" || returnPath === ""
      ? "/login"
      : `/login?return=${encodeURIComponent(returnPath)}`;
  window.location.assign(target);
}

type BaseRoute = Extract<AppRoute, { screen: "home" } | { screen: "mail" }>;

function pathForBaseRoute(route: BaseRoute): string {
  if (route.screen === "home") return "/";
  const base = route.tab === "quarantine" ? "/quarantine" : "/mail";
  const path = route.mailId !== undefined ? `${base}/${route.mailId}` : base;
  const params = new URLSearchParams();
  if (route.tab !== undefined && route.tab !== "quarantine") {
    params.set("tab", route.tab);
  }
  if (route.addressId !== undefined) params.set("address", route.addressId);
  const qs = params.toString();
  return qs === "" ? path : `${path}?${qs}`;
}

function ComparePlans() {
  const { locale, navigate } = useApp();
  return <Subscription ja={locale === "ja"} navigate={navigate} comparing />;
}
export function App({ api: providedApi }: { api?: ScreenApiClient } = {}) {
  const useDevMock =
    import.meta.env.DEV &&
    providedApi === undefined &&
    new URLSearchParams(window.location.search).get("mock") === "1";

  const defaultApi = useMemo(
    () =>
      providedApi ??
      (useDevMock ? null : createHttpScreenApiClient(redirectToLogin)),
    [providedApi, useDevMock],
  );
  const { route, navigate } = useRouter();
  const [searchOpen, setSearchOpen] = useState(false);
  const [guide, setGuide] = useState<
    "start" | "help" | "connect" | "closed" | null
  >(null);
  const [registerOpen, setRegisterOpen] = useState(false);
  const [overlayAgentId, setOverlayAgentId] = useState<string | undefined>(
    undefined,
  );
  const lastBaseRouteRef = useRef<BaseRoute>({ screen: "home" });

  useEffect(() => {
    if (route.screen === "home" || route.screen === "mail") {
      lastBaseRouteRef.current = route;
    }
    if (route.screen !== "mail") {
      setOverlayAgentId(undefined);
    }
  }, [route]);

  if (useDevMock && DevMockApp !== null) {
    return (
      <Suspense fallback={null}>
        <DevMockApp />
      </Suspense>
    );
  }

  if (route.screen === "dev_catalog" && DevComponentCatalog !== null) {
    return (
      <Suspense fallback={null}>
        <DevComponentCatalog />
      </Suspense>
    );
  }

  if (defaultApi === null) return null;

  const baseRoute: BaseRoute =
    route.screen === "home" || route.screen === "mail"
      ? route
      : lastBaseRouteRef.current;

  const activeNav = route.screen === "dev_catalog" ? "home" : route.screen;
  const approvalId = route.screen === "home" ? route.approvalId : undefined;
  const agentId = route.screen === "home" ? route.agentId : undefined;
  const agentTab = route.screen === "home" ? route.agentTab : undefined;
  const settingsOpen = route.screen === "settings";
  if (settingsOpen && route.tab === "compare" && hosted())
    return (
      <AppProvider api={defaultApi} navigate={navigate}>
        <ComparePlans />
      </AppProvider>
    );

  return (
    <AppProvider api={defaultApi} navigate={navigate}>
      <AppShell
        onGuide={setGuide}
        activeNav={activeNav}
        onOpenSearch={() => setSearchOpen(true)}
      >
        {baseRoute.screen === "home" ? (
          <HomeScreen onOpenRegister={() => setRegisterOpen(true)} />
        ) : (
          <MailScreen
            {...(baseRoute.tab !== undefined
              ? { initialTab: baseRoute.tab }
              : {})}
            {...(baseRoute.mailId !== undefined
              ? { initialMailId: baseRoute.mailId }
              : {})}
            {...(baseRoute.addressId !== undefined
              ? { initialAddressId: baseRoute.addressId }
              : {})}
            onOpenAgent={(id) => setOverlayAgentId(id)}
          />
        )}
      </AppShell>

      <ApprovalPopup approvalId={approvalId} onClose={() => navigate("/")} />
      <AgentDetailPopup
        agentId={agentId ?? overlayAgentId}
        {...(agentTab !== undefined ? { initialTab: agentTab } : {})}
        onClose={() => {
          if (overlayAgentId !== undefined && agentId === undefined) {
            setOverlayAgentId(undefined);
          } else {
            navigate("/");
          }
        }}
      />
      <SettingsPopup
        open={settingsOpen}
        tab={route.screen === "settings" ? route.tab : undefined}
        {...(route.screen === "settings" && route.agentId !== undefined
          ? { initialAgentId: route.agentId }
          : {})}
        onClose={() => navigate(pathForBaseRoute(lastBaseRouteRef.current))}
      />
      <GettingStarted
        visible={
          !registerOpen &&
          !searchOpen &&
          (guide === "start" ||
            (guide === null &&
              route.screen === "home" &&
              !agentId &&
              !approvalId))
        }
        requested={guide === "start"}
        onClose={() => setGuide("closed")}
        onHelp={() => setGuide("help")}
        onRegister={() => {
          setGuide("start");
          setRegisterOpen(true);
        }}
      />
      {(guide === "help" || guide === "connect") && (
        <HelpCenter
          connection={guide === "connect"}
          onClose={() => setGuide("closed")}
          onStart={() => setGuide("start")}
          onRegister={() => {
            setGuide("closed");
            setRegisterOpen(true);
          }}
        />
      )}
      <RegisterAgentPopup
        onHelp={() => {
          setRegisterOpen(false);
          setGuide("connect");
        }}
        open={registerOpen}
        onClose={() => setRegisterOpen(false)}
      />
      <SearchPopup
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        onOpenRegister={() => setRegisterOpen(true)}
      />
    </AppProvider>
  );
}
