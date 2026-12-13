// Vite build and dev server config for the React screen app (web/).
// Production builds emit static files to dist/web, served by the Worker via
// Workers Static Assets (wrangler.jsonc).
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { licenseText } from "./scripts/licenses.ts";

const WORKER_DEV_ORIGIN = "http://127.0.0.1:8787";

export default defineConfig({
  root: "web",
  plugins: [
    react(),
    {
      name: "license-notices",
      apply: "build",
      generateBundle() {
        this.emitFile({
          type: "asset",
          fileName: "licenses.txt",
          source: licenseText(import.meta.dirname),
        });
      },
    },
  ],
  build: {
    outDir: "../dist/web",
    emptyOutDir: true,
  },
  server: {
    proxy: {
      "/api": WORKER_DEV_ORIGIN,
      "/auth": WORKER_DEV_ORIGIN,
      "/login": WORKER_DEV_ORIGIN,
      "/oauth": WORKER_DEV_ORIGIN,
    },
  },
});
