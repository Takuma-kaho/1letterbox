import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Logic where a mistake would open a hole or make data wrong. Branch coverage
// must stay at 90% or more for these files.
// See docs/05_development/00_test_plan.md「4-1. 対象」 and「4-3. 合格の基準」
const SECURITY_LOGIC = [
  "src/ops/core/run-operation.ts",
  "src/ops/auth/authenticate.ts",
  "src/ops/core/rate-limiter.ts",
  "src/shared/ids.ts",
  "src/shared/crypto.ts",
  "src/ops/auth/login.ts",
  "src/ops/agents/connect-agent.ts",
  "src/entry/auth/cookies.ts",
  "src/ops/receive/dkim.ts",
  "src/ops/approvals/approvals.ts",
  "src/ops/approvals/approve.ts",
  "src/ops/addresses/register-service.ts",
  "src/ops/mails/get-code.ts",
  "src/ops/receive/reply-match.ts",
  "src/ops/send/send-mail.ts",
  "src/ops/agents/change-permission.ts",
  "src/ops/core/expiry.ts",
  "src/ops/agents/anomaly.ts",
];

// Tests run inside the Workers runtime, with the bindings from wrangler.jsonc.
export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      // Never reach Cloudflare from tests.
      remoteBindings: false,
      // Test values only. GitHub is faked in the tests.
      miniflare: {
        bindings: {
          GITHUB_CLIENT_ID: "test-client-id",
          GITHUB_CLIENT_SECRET: "test-client-secret",
          GOOGLE_CLIENT_ID: "test-google-client-id",
          GOOGLE_CLIENT_SECRET: "test-google-client-secret",
          ALLOWED_GITHUB_LOGIN: "Test-Owner",
          ADDRESS_DOMAIN: "agent.example.com",
          // 32 zero bytes. A test value only.
          ENCRYPTION_KEY: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
        },
      },
    }),
  ],
  test: {
    exclude: ["node_modules/**", "dist/**", "web/**"],
    coverage: {
      provider: "istanbul",
      include: SECURITY_LOGIC,
      reporter: ["text"],
      thresholds: Object.fromEntries(
        SECURITY_LOGIC.map((file) => [file, { branches: 90 }]),
      ),
    },
  },
});
