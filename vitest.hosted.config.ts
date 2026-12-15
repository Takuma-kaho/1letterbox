// Separate in-memory bindings for the hosted stack, including a local D1.
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Keep branch coverage consistent with the shared Worker security checks.
const boundaries = [
  "src/entry/web/hosted.ts",
  "src/ops/auth/route.ts",
  "src/ops/core/hosted-expiry.ts",
  "src/ops/core/hosted-mail.ts",
  "src/ops/mails/hosted-links.ts",
  "src/ops/receive/hosted-jobs.ts",
  "src/ops/receive/receipt-cleanup.ts",
  "src/store/access-routes.ts",
  "src/store/data-store.ts",
  "src/store/directory.ts",
  "src/store/limits.ts",
  "src/store/mail-keys.ts",
  "src/store/mail-content.ts",
  "src/store/mail-filter.ts",
  "src/store/personal-files.ts",
  "src/store/personal-key.ts",
  "src/store/private-attachment-rules.ts",
  "src/store/receipts.ts",
  "src/store/sender-secrets.ts",
];

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      remoteBindings: false,
      miniflare: {
        d1Databases: ["HOSTED_DB"],
        bindings: {
          EDITION: "hosted",
          HOSTED_APP_ORIGIN: "https://app.example",
          GOOGLE_CLIENT_ID: "example",
          GOOGLE_CLIENT_SECRET: "test",
          GITHUB_CLIENT_ID: "example",
          GITHUB_CLIENT_SECRET: "test",
          ADDRESS_DOMAIN: "agent.example.com",
          ATTACHMENT_DELIVERY: "url",
          HOSTED_ROUTE_KEY: btoa("r".repeat(32)),
          HOSTED_LINK_KEY: btoa("l".repeat(32)),
          HOSTED_WRAP_KEY: btoa("w".repeat(32)),
        },
      },
    }),
  ],
  test: {
    include: ["test/hosted/**/*.hosted.ts"],
    coverage: {
      provider: "istanbul",
      include: boundaries,
      reporter: ["text"],
      thresholds: Object.fromEntries(
        boundaries.map((file) => [file, { branches: 90 }]),
      ),
    },
  },
});
