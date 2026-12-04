// Vitest config for browser/DOM component tests under web/.
// Worker runtime tests run separately via vitest.config.ts.
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    include: ["web/**/*.test.{ts,tsx}"],
  },
});
