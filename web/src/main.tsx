// Browser entry point for the 1LetterBox screen application.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/tokens.css";
import "./styles/base.css";
import { Join } from "./hosted/Join";
import { hosted, confirmBrowserSelection } from "./hosted/client";
import { App } from "./App";
import { registerServiceWorker } from "./lib/push";

const rootElement = document.getElementById("root");
if (rootElement !== null) {
  createRoot(rootElement).render(
    <StrictMode>
      {hosted() &&
      ["/login", "/signup", "/join", "/verify"].includes(
        window.location.pathname,
      ) ? (
        <Join />
      ) : (
        <App />
      )}
    </StrictMode>,
  );
}

registerServiceWorker();

if (hosted()) {
  void confirmBrowserSelection();
  window.addEventListener("online", () => void confirmBrowserSelection());
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) void confirmBrowserSelection();
  });
}
