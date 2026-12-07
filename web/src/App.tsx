// Root component of the 1LetterBox screen application.
// Connects to the real /api/ops/* screen API by default (redirecting to /login
// on HTTP 401). In local Vite dev mode only, appending ?mock=1 loads the
// in-memory stage 5 mock so screens can be previewed without GitHub OAuth;
// Vite tree-shakes both the dev catalog and mock client out of production builds.
import { lazy, Suspense, useMemo, useState } from "react";
import { createHttpScreenApiClient, type ScreenApiClient } from "./lib/api";
import { useRouter } from "./lib/router";
import { AgentDetailPopup } from "./popups/AgentDetailPopup";
import { ApprovalPopup } from "./popups/ApprovalPopup";
import { RegisterAgentPopup } from "./popups/RegisterAgentPopup";
import { SearchPopup } from "./popups/SearchPopup";
import { HomeScreen } from "./screens/HomeScreen";
import { MailScreen } from "./screens/MailScreen";
import { SettingsScreen } from "./screens/SettingsScreen";
import { AppProvider } from "./shell/AppContext";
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
  const [registerOpen, setRegisterOpen] = useState(false);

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

  const activeNav = route.screen === "dev_catalog" ? "home" : route.screen;
  const approvalId = route.screen === "home" ? route.approvalId : undefined;
  const agentId = route.screen === "home" ? route.agentId : undefined;
  const agentTab = route.screen === "home" ? route.agentTab : undefined;

  return (
    <AppProvider api={defaultApi} navigate={navigate}>
      <AppShell activeNav={activeNav} onOpenSearch={() => setSearchOpen(true)}>
        {activeNav === "home" && (
          <HomeScreen onOpenRegister={() => setRegisterOpen(true)} />
        )}
        {activeNav === "mail" && route.screen === "mail" && (
          <MailScreen
            {...(route.tab !== undefined ? { initialTab: route.tab } : {})}
            {...(route.mailId !== undefined
              ? { initialMailId: route.mailId }
              : {})}
            {...(route.addressId !== undefined
              ? { initialAddressId: route.addressId }
              : {})}
          />
        )}
        {activeNav === "settings" && route.screen === "settings" && (
          <SettingsScreen
            tab={route.tab}
            {...(route.agentId !== undefined
              ? { initialAgentId: route.agentId }
              : {})}
          />
        )}
      </AppShell>

      <ApprovalPopup approvalId={approvalId} onClose={() => navigate("/")} />
      <AgentDetailPopup
        agentId={agentId}
        {...(agentTab !== undefined ? { initialTab: agentTab } : {})}
        onClose={() => navigate("/")}
      />
      <RegisterAgentPopup
        open={registerOpen}
        onClose={() => setRegisterOpen(false)}
      />
      <SearchPopup open={searchOpen} onClose={() => setSearchOpen(false)} />
    </AppProvider>
  );
}
