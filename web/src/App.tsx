// Root component of the 1LetterBox screen app.
// In development (import.meta.env.DEV), /_dev/components renders the
// interactive UI component catalog. Vite strips the entire dev branch out of
// production builds (dist/web).
import { lazy, Suspense } from "react";

const DEV_CATALOG_PATH = "/_dev/components";

const DevComponentCatalog = import.meta.env.DEV
  ? lazy(() =>
      import("./dev/ComponentCatalog").then((mod) => ({
        default: mod.ComponentCatalog,
      })),
    )
  : null;

export function App() {
  if (
    DevComponentCatalog !== null &&
    window.location.pathname === DEV_CATALOG_PATH
  ) {
    return (
      <Suspense fallback={null}>
        <DevComponentCatalog />
      </Suspense>
    );
  }

  return (
    <main>
      <h1>1LetterBox</h1>
      {DevComponentCatalog !== null && (
        <p>
          <a href={DEV_CATALOG_PATH}>Open UI component catalog</a>
        </p>
      )}
    </main>
  );
}
