// Root component of the 1LetterBox screen application.
// Wires URL routing, AppProvider (currently backed by the stage 5 mock
// client), AppShell, screens, popups, and the dev-only component catalog.
import { lazy, Suspense, useMemo, useState } from "react";
import { Text } from "./components/Text";
import { t } from "./lib/i18n";
import { createMockScreenApiClient } from "./lib/mock-api";
import { useRouter } from "./lib/router";
import { AgentDetailPopup } from "./popups/AgentDetailPopup";
import { ApprovalPopup } from "./popups/ApprovalPopup";
import { RegisterAgentPopup } from "./popups/RegisterAgentPopup";
import { SearchPopup } from "./popups/SearchPopup";
import { HomeScreen } from "./screens/HomeScreen";
import { MailScreen } from "./screens/MailScreen";
import { AppProvider, useApp } from "./shell/AppContext";
import { AppShell } from "./shell/AppShell";

const DevComponentCatalog = import.meta.env.DEV
  ? lazy(() =>
      import("./dev/ComponentCatalog").then((mod) => ({
        default: mod.ComponentCatalog,
      })),
    )
  : null;

function PlaceholderBody({
  titleKey,
  noteKey,
}: {
  titleKey: string;
  noteKey?: string;
}) {
  const { locale } = useApp();
  return (
    <section>
      <Text variant="pageTitle">{t(locale, titleKey)}</Text>
      {noteKey !== undefined && (
        <Text variant="secondary" tone="secondary">
          {t(locale, noteKey)}
        </Text>
      )}
    </section>
  );
}

export function App() {
  const api = useMemo(() => createMockScreenApiClient(), []);
  const { route, navigate } = useRouter();
  const [searchOpen, setSearchOpen] = useState(false);
  const [registerOpen, setRegisterOpen] = useState(false);

  if (route.screen === "dev_catalog" && DevComponentCatalog !== null) {
    return (
      <Suspense fallback={null}>
        <DevComponentCatalog />
      </Suspense>
    );
  }

  const activeNav = route.screen === "dev_catalog" ? "home" : route.screen;
  const approvalId = route.screen === "home" ? route.approvalId : undefined;
  const agentId = route.screen === "home" ? route.agentId : undefined;
  const agentTab = route.screen === "home" ? route.agentTab : undefined;

  return (
    <AppProvider api={api} navigate={navigate}>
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
        {activeNav === "settings" && (
          <PlaceholderBody
            titleKey="settings.title"
            noteKey="settings.stageNote"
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
