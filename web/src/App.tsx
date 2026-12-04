// Root component of the 1LetterBox screen application.
// Wires URL routing, AppProvider (currently backed by the stage 5 mock
// client), AppShell, and the dev-only component catalog (/_dev/components).
import { lazy, Suspense, useMemo } from "react";
import { Text } from "./components/Text";
import { t } from "./lib/i18n";
import { createMockScreenApiClient } from "./lib/mock-api";
import { useRouter } from "./lib/router";
import { HomeScreen } from "./screens/HomeScreen";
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

  if (route.screen === "dev_catalog" && DevComponentCatalog !== null) {
    return (
      <Suspense fallback={null}>
        <DevComponentCatalog />
      </Suspense>
    );
  }

  const activeNav = route.screen === "dev_catalog" ? "home" : route.screen;

  return (
    <AppProvider api={api} navigate={navigate}>
      <AppShell activeNav={activeNav} onOpenSearch={() => undefined}>
        {activeNav === "home" && (
          <HomeScreen onOpenRegister={() => undefined} />
        )}
        {activeNav === "mail" && <PlaceholderBody titleKey="nav.mail" />}
        {activeNav === "settings" && (
          <PlaceholderBody
            titleKey="settings.title"
            noteKey="settings.stageNote"
          />
        )}
      </AppShell>
    </AppProvider>
  );
}
